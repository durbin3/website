// What a set of meals still to be made needs you to buy. For each ingredient: how much the
// meals use, how much is in the house (stock), how much to buy once rounded up to the pack
// size it's sold in, and how much will be left over.
//
// The arithmetic happens in one base unit per ingredient (the unit it's sold in, else the
// unit the recipes use), so it only applies when every amount converts to that unit. When
// an ingredient has no pack size and nothing in stock, there's nothing to subtract or round,
// and it's listed exactly as the recipes add up.
//
// Staples are different: salt, spices, oils and the like are either in the house or not, so
// any stock item for a staple covers whatever the meals use, whatever its amount or place.

import { mealParts } from './meals';
import { Meal, MealPart, RecipesById, Registry, ShowAsRule, StockItem } from './model';
import { formatQuantity, normalizeUnit, parseQuantity } from './quantity';
import { activeIngredients, capitalize } from './recipe';
import {
    AmountPart,
    BUILTIN_CONVERSIONS,
    UnitGraph,
    combineAmounts,
    reachable,
    unitGraph,
} from './units';

export interface Usage {
    id: string;
    name: string;
    /** Totals per unit. */
    amounts: Map<string, number>;
    /** Amounts that aren't numbers, as written. */
    other: Set<string>;
    sources: Set<string>;
}

/** Per-unit totals of every ingredient the parts (mains and sides) use. */
export function usage(
    parts: MealPart[],
    recipesById: RecipesById,
    registry: Registry,
): Map<string, Usage> {
    const items = new Map<string, Usage>();
    for (const part of parts) {
        const recipe = recipesById[part.recipeId];
        if (!recipe) continue;
        const scale = Number(part.scale) || 1;
        for (const ing of activeIngredients(recipe)) {
            const key = ing.ingredientId ?? ing.item.trim().toLowerCase();
            if (!key) continue;
            if (!items.has(key)) {
                const name = registry.ingredients[key]?.name ?? ing.item;
                items.set(key, {
                    id: key,
                    name: capitalize(name.trim()),
                    amounts: new Map(),
                    other: new Set(),
                    sources: new Set(),
                });
            }
            const agg = items.get(key)!;
            const qty = parseQuantity(ing.quantity);
            const unit = normalizeUnit(ing.unit);
            if (qty != null) agg.amounts.set(unit, (agg.amounts.get(unit) ?? 0) + qty * scale);
            else {
                const raw = [ing.quantity, ing.unit].filter((s) => s && s.trim()).join(' ');
                if (raw) agg.other.add(raw);
            }
            agg.sources.add(scale === 1 ? recipe.name : `${recipe.name} ×${formatQuantity(scale)}`);
        }
    }
    return items;
}

/** Amounts as text: unitless counts first ("2"), then units alphabetically, then anything unparsed. */
export function formatAmounts(amounts: AmountPart[][], other: Iterable<string> = []): string {
    const sorted = [...amounts].sort((a, b) =>
        a[0].unit === '' ? -1 : b[0].unit === '' ? 1 : a[0].unit.localeCompare(b[0].unit),
    );
    const parts = sorted.flatMap((group) =>
        group.map((p) => `${formatQuantity(p.qty)} ${p.unit}`.trim()),
    );
    return [...parts, ...other].join(' + ');
}

const EPS = 1e-9;

/** The total as one amount ("1 cup + 2 tbsp" as 18 tbsp), or null when the amounts don't all convert. */
function usedAs(
    usedAmounts: AmountPart[][],
    other: Set<string>,
    edges: UnitGraph,
): AmountPart | null {
    if (usedAmounts.length !== 1 || other.size) return null;
    const parts = usedAmounts[0];
    const unit = parts.at(-1)!.unit;
    const size = reachable(edges, unit);
    if (!parts.every((p) => size.has(p.unit))) return null;
    return { qty: parts.reduce((sum, p) => sum + p.qty * size.get(p.unit)!, 0), unit };
}

export interface NeedMath {
    /** The unit the arithmetic is in. */
    base: string;
    usedQty: number;
    haveQty: number;
    buyQty: number;
    leftoverQty: number;
    packs: number | null;
    pack: AmountPart | null;
}

/** One ingredient the meals use. */
export interface Need {
    id: string;
    name: string;
    sources: string[];
    section: string | null;
    staple: boolean;
    notListed: boolean;
    /** A staple that's in stock, which covers it. */
    haveStaple: boolean;
    thaw: boolean;
    shelfLifeDays: number | null;
    /** The recipes' total as text. */
    used: string;
    /** The same as one amount when every amount converts to one unit. */
    usedAs: AmountPart | null;
    /** The recipes' totals per unit, before combining. */
    amounts: [string, number][];
    unconverted: boolean;
    /** Stock in a unit that doesn't convert, so isn't counted. */
    storedOther: string[];
    /** Set when there's a pack size or stock to account for and everything converts to one unit. */
    math: NeedMath | null;
    edges: UnitGraph;
    preferred: string | null;
    showAs: ShowAsRule[] | null;
}

export function computeNeeds(
    meals: Pick<Meal, 'recipeId' | 'takeout' | 'scale' | 'sides'>[],
    recipesById: RecipesById,
    registry: Registry,
    stock: StockItem[],
): Need[] {
    return [...usage(meals.flatMap(mealParts), recipesById, registry).values()].map((agg) => {
        const info = registry.ingredients[agg.id] ?? { name: agg.name };
        // Standard conversions always apply, so 3 tsp can read as 1 tbsp even for an ingredient only ever used in teaspoons.
        const edges = unitGraph([...BUILTIN_CONVERSIONS, ...(info.conversions ?? [])]);
        const preferred = info.purchase?.unit == null ? null : normalizeUnit(info.purchase.unit);
        const showAs = info.showAs ?? null;
        const usedAmounts = combineAmounts(agg.amounts, edges, preferred, showAs);
        const entry: Need = {
            id: agg.id,
            name: agg.name,
            sources: [...agg.sources],
            section: info.section ?? null,
            staple: !!info.staple,
            notListed: !!info.notListed,
            haveStaple: !!info.staple && stock.some((s) => s.ingredientId === agg.id),
            thaw: !!info.thaw,
            shelfLifeDays: info.shelfLifeDays ?? null,
            used: formatAmounts(usedAmounts, agg.other),
            usedAs: usedAs(usedAmounts, agg.other, edges),
            amounts: [...agg.amounts],
            unconverted: usedAmounts.length > 1,
            math: null,
            storedOther: [],
            edges,
            preferred,
            showAs,
        };

        if (entry.haveStaple) return entry;
        const packQty = parseQuantity(info.purchase?.qty);
        const pack =
            packQty != null && packQty > 0
                ? { qty: packQty, unit: normalizeUnit(info.purchase!.unit) }
                : null;
        // Stock without an amount is a note to self, not something to count.
        const have = stock.filter(
            (s) => s.ingredientId === agg.id && (parseQuantity(s.qty) ?? 0) > 0,
        );
        const units = [...agg.amounts.keys()];
        if ((!pack && !have.length) || agg.other.size || !units.length) return entry;

        const base =
            pack?.unit ??
            (preferred != null && reachable(edges, preferred).has(units[0]) ? preferred : units[0]);
        const size = reachable(edges, base);
        if (!units.every((u) => size.has(u))) return entry;
        const usedQty = units.reduce((sum, u) => sum + agg.amounts.get(u)! * size.get(u)!, 0);
        // Stock in a unit that doesn't convert can't be counted.
        const sizeOf = (s: StockItem) => size.get(normalizeUnit(s.unit));
        const haveQty = have.reduce((sum, s) => sum + parseQuantity(s.qty)! * (sizeOf(s) ?? 0), 0);
        entry.storedOther = have
            .filter((s) => sizeOf(s) == null)
            .map((s) => `${s.qty} ${s.unit ?? ''}`.trim());
        const short = Math.max(0, usedQty - haveQty);
        const packs = pack ? Math.ceil(short / pack.qty - EPS) : null;
        const buyQty = pack ? packs! * pack.qty : short;
        entry.math = {
            base,
            usedQty,
            haveQty,
            buyQty,
            leftoverQty: Math.max(0, buyQty + haveQty - usedQty),
            packs,
            pack,
        };
        return entry;
    });
}

/** An amount in an entry's base unit as kitchen-friendly text. */
export function amountText(entry: Need, qty: number): string {
    if (qty <= EPS || !entry.math) return '0';
    const { base, pack } = entry.math;
    return formatAmounts(
        combineAmounts(
            new Map([[base, qty]]),
            entry.edges,
            pack ? base : entry.preferred,
            pack ? null : entry.showAs,
        ),
    );
}
