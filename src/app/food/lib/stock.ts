// Stock is what is in the house now. Shopping adds to it and cooking takes from it. Both
// return the exact changes they made, so Undo can reverse that one change and nothing else.
//
// Staples stay have-it-or-not. Amounts drift from reality over time (a spill, a snack), so
// they stay editable by hand; nothing here tries to be exact beyond the recipes' numbers.

import { MealPart, RecipesById, Registry, StockChange, StockItem, StockLocation } from './model';
import { Need, usage } from './needs';
import { formatQuantity, normalizeUnit, parseQuantity } from './quantity';
import { BUILTIN_CONVERSIONS, reachable, unitGraph } from './units';

const EPS = 1e-6;

/** Where a newly bought ingredient goes: with what we already have, else by how it keeps. */
function defaultLocation(need: Need, stock: StockItem[]): StockLocation {
    const existing = stock.find((s) => s.ingredientId === need.id);
    if (existing?.location != null) return existing.location;
    if (need.staple) return 'pantry';
    // Meat that gets thawed lives in the freezer until it's needed.
    if (need.thaw) return 'freezer';
    return need.shelfLifeDays ? 'fridge' : 'pantry';
}

/**
 * "Done shopping": add the bought amount of every ticked line to stock. Unticked lines are
 * not touched, so they stay on the list. A ticked staple becomes "have it". Lines left off
 * the list, and amounts that aren't numbers, add nothing.
 */
export function shoppingChanges(
    needs: Need[],
    ticked: ReadonlySet<string>,
    stock: StockItem[],
    date: string,
    newId: () => string,
): StockChange[] {
    const changes: StockChange[] = [];
    const add = (need: Need, amount?: { qty: number; unit: string }) => {
        const item: StockItem = {
            id: newId(),
            ingredientId: need.id,
            ...(amount ? { qty: formatQuantity(amount.qty), unit: amount.unit } : {}),
            location: defaultLocation(need, stock),
            added: date,
        };
        changes.push({ stockId: item.id, before: null, after: item });
    };
    for (const need of needs) {
        if (!ticked.has(need.id) || need.notListed) continue;
        if (need.staple) {
            if (!need.haveStaple) add(need);
        } else if (need.math) {
            if (need.math.buyQty > EPS) add(need, { qty: need.math.buyQty, unit: need.math.base });
        } else if (need.usedAs) {
            add(need, need.usedAs);
        } else {
            for (const [unit, qty] of need.amounts) add(need, { qty, unit });
        }
    }
    return changes;
}

// Use what goes off first: the fridge before the pantry before the freezer, oldest first.
const USE_ORDER: Record<string, number> = { fridge: 0, pantry: 1, '': 2, freezer: 3 };

/**
 * Marking a meal cooked: take its ingredients out of stock, at the meal's scale, sides
 * included. Staples and stock without an amount are left alone, as is any amount that
 * doesn't convert to the stock's unit. Stock never goes below zero; an item used up is
 * removed.
 */
export function cookingChanges(
    parts: MealPart[],
    recipesById: RecipesById,
    registry: Registry,
    stock: StockItem[],
): StockChange[] {
    const changes: StockChange[] = [];
    for (const use of usage(parts, recipesById, registry).values()) {
        const info = registry.ingredients[use.id];
        if (info?.staple) continue;
        const edges = unitGraph([...BUILTIN_CONVERSIONS, ...(info?.conversions ?? [])]);
        const items = stock
            .filter((s) => s.ingredientId === use.id && (parseQuantity(s.qty) ?? 0) > 0)
            .sort(
                (a, b) =>
                    (USE_ORDER[a.location ?? ''] ?? 2) - (USE_ORDER[b.location ?? ''] ?? 2) ||
                    (a.added ?? '').localeCompare(b.added ?? ''),
            );
        // How much of each item is left as this meal's amounts come out of it.
        const left = new Map(items.map((s) => [s.id, parseQuantity(s.qty)!]));
        for (const [unit, qty] of use.amounts) {
            // Each stock unit's size in the recipe's unit.
            const size = reachable(edges, unit);
            let need = qty;
            for (const item of items) {
                if (need <= EPS) break;
                const each = size.get(normalizeUnit(item.unit));
                if (each == null) continue;
                const have = left.get(item.id)!;
                const taken = Math.min(have, need / each);
                left.set(item.id, have - taken);
                need -= taken * each;
            }
        }
        for (const item of items) {
            const now = left.get(item.id)!;
            if (Math.abs(now - parseQuantity(item.qty)!) <= EPS) continue;
            changes.push({
                stockId: item.id,
                before: item,
                after: now <= EPS ? null : { ...item, qty: formatQuantity(now) },
            });
        }
    }
    return changes;
}

/** Stock with the changes applied. */
export function applyStockChanges(stock: StockItem[], changes: StockChange[]): StockItem[] {
    const byId = new Map(changes.map((c) => [c.stockId, c]));
    const kept = stock.flatMap((s) => {
        const change = byId.get(s.id);
        if (!change) return [s];
        return change.after ? [change.after] : [];
    });
    const created = changes
        .filter((c) => c.after && !stock.some((s) => s.id === c.stockId))
        .map((c) => c.after!);
    return [...kept, ...created];
}

const same = (a: StockItem | null | undefined, b: StockItem | null) =>
    JSON.stringify(a ?? null) === JSON.stringify(b);

/**
 * The changes that undo `changes`, or null when one of the stock items has been edited
 * since. Undo reverses one change; it never overwrites someone else's later edit.
 */
export function reverseStockChanges(
    stock: StockItem[],
    changes: StockChange[],
): StockChange[] | null {
    const byId = new Map(stock.map((s) => [s.id, s]));
    if (!changes.every((c) => same(byId.get(c.stockId), c.after))) return null;
    return changes.map((c) => ({ stockId: c.stockId, before: c.after, after: c.before }));
}
