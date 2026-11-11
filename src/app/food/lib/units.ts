// Unit conversions for adding amounts up. A conversion reads "<qty> <unit> = <equals> <toUnit>",
// e.g. 1 cup = 16 tbsp, or for one ingredient, 1 (each) chicken breast = 1/2 lb. Conversions
// chain, so 1 tsp + 1 cup combine even though no single rule links them.
import { Conversion, ShowAsRule } from './model';
import { isNiceQuantity, normalizeUnit, parseQuantity } from './quantity';

export const BUILTIN_CONVERSIONS: Conversion[] = [
    { qty: '1', unit: 'tbsp', equals: '3', toUnit: 'tsp' },
    { qty: '1', unit: 'cup', equals: '16', toUnit: 'tbsp' },
    { qty: '1', unit: 'fl oz', equals: '2', toUnit: 'tbsp' },
    { qty: '1', unit: 'pint', equals: '2', toUnit: 'cup' },
    { qty: '1', unit: 'quart', equals: '2', toUnit: 'pint' },
    { qty: '1', unit: 'gallon', equals: '4', toUnit: 'quart' },
    { qty: '1', unit: 'cup', equals: '236.6', toUnit: 'ml' },
    { qty: '1', unit: 'l', equals: '1000', toUnit: 'ml' },
    { qty: '1', unit: 'lb', equals: '16', toUnit: 'oz' },
    { qty: '1', unit: 'oz', equals: '28.35', toUnit: 'g' },
    { qty: '1', unit: 'kg', equals: '1000', toUnit: 'g' },
    { qty: '1', unit: 'tsp', equals: '16', toUnit: 'pinch' },
];

export const KNOWN_UNITS = [
    '',
    ...new Set(BUILTIN_CONVERSIONS.flatMap((c) => [c.unit, c.toUnit])),
    'clove',
    'can',
];

/** Adjacency map: unit -> [[otherUnit, k]] meaning 1 unit = k otherUnit. */
export type UnitGraph = Map<string, [string, number][]>;
/** Each reachable unit's size in root units (1 unit = size root). */
export type UnitSizes = Map<string, number>;
/** One amount as parts that add up, e.g. [1/2 cup, 1 tbsp]. */
export interface AmountPart {
    qty: number;
    unit: string;
}

export function unitGraph(conversions: Conversion[]): UnitGraph {
    const edges: UnitGraph = new Map();
    const add = (a: string, b: string, k: number) => {
        if (!edges.has(a)) edges.set(a, []);
        edges.get(a)!.push([b, k]);
    };
    for (const c of conversions) {
        const qty = parseQuantity(c.qty);
        const equals = parseQuantity(c.equals);
        const a = normalizeUnit(c.unit);
        const b = normalizeUnit(c.toUnit);
        if (qty == null || equals == null || !(qty > 0 && equals > 0) || a === b) continue;
        add(a, b, equals / qty);
        add(b, a, qty / equals);
    }
    return edges;
}

/** Every unit reachable from `root`, with its size in roots. */
export function reachable(edges: UnitGraph, root: string): UnitSizes {
    const size: UnitSizes = new Map([[root, 1]]);
    const queue = [root];
    while (queue.length) {
        const x = queue.shift()!;
        for (const [y, k] of edges.get(x) ?? []) {
            if (!size.has(y)) {
                size.set(y, size.get(x)! / k);
                queue.push(y);
            }
        }
    }
    return size;
}

// Spoon and cup units a total may be re-expressed in, even if no recipe used them (3 tsp
// reads better as 1 tbsp), as long as the conversions reach them.
const MEASURE_UNITS = ['tsp', 'tbsp', 'cup'];

// How much of a unit reads naturally: below `min` or at/above `max`, a neighbouring unit is
// better (1/2 tbsp → 1 1/2 tsp, 3 tsp → 1 tbsp).
const UNIT_RANGE: Record<string, [number, number]> = { tsp: [0.125, 3], tbsp: [1, 4] };
const DEFAULT_RANGE: [number, number] = [0.249, 12.001];
const inRange = (u: string, q: number) => {
    const [min, max] = UNIT_RANGE[u] ?? DEFAULT_RANGE;
    return q >= min - 1e-9 && q < max;
};
// Cups read best in quarters and thirds; 3/8 cup is technically right but awkward.
const isWhole = (n: number) => Math.abs(n - Math.round(n)) < 0.02;
const isNiceIn = (u: string, q: number) =>
    u === 'cup' ? isWhole(q * 4) || isWhole(q * 3) : isNiceQuantity(q);

// An ingredient's "show in" rules pick the unit its amounts read in:
//   showAs: [{ unit: 'stick', from: { qty: '1/2', unit: 'cup' } }, { unit: 'tbsp' }]
// The rule with the largest `from` the amount reaches wins; a rule without `from` covers
// everything below. Rules whose units don't convert are skipped.
function pickShowUnit(
    total: number,
    size: UnitSizes,
    rules: ShowAsRule[] | null | undefined,
): string | null {
    let best: { unit: string; threshold: number } | null = null;
    let fallback: string | null = null;
    for (const r of rules ?? []) {
        const unit = normalizeUnit(r.unit);
        if (!size.has(unit)) continue;
        const fromQty = r.from ? parseQuantity(r.from.qty) : null;
        if (!r.from || fromQty == null) {
            if (fallback == null) fallback = unit;
            continue;
        }
        const fromUnit = normalizeUnit(r.from.unit ?? r.unit);
        if (!size.has(fromUnit)) continue;
        const threshold = fromQty * size.get(fromUnit)!;
        if (total >= threshold - 1e-9 && (best == null || threshold > best.threshold))
            best = { unit, threshold };
    }
    return best?.unit ?? fallback;
}

/** The unit `qty` `unit` of an ingredient should read in under its show-in rules, or null for as written. */
export function showUnitFor(
    qty: number | null,
    unit: string,
    rules: ShowAsRule[] | null | undefined,
    edges: UnitGraph,
): string | null {
    if (!rules?.length || qty == null) return null;
    return pickShowUnit(qty, reachable(edges, normalizeUnit(unit)), rules);
}

/**
 * Combine per-unit totals into as few amounts as the conversions allow. Each result is a
 * list of parts that add up to one amount, e.g. [1/2 cup, 1 tbsp]. `preferredUnit` (an
 * ingredient's "sold as" unit, null for automatic) is used whenever it's reachable;
 * otherwise `showAs` rules, then kitchen-friendly units.
 */
export function combineAmounts(
    amounts: Map<string, number>,
    edges: UnitGraph,
    preferredUnit: string | null = null,
    showAs: ShowAsRule[] | null = null,
): AmountPart[][] {
    const left = new Map(amounts);
    const result: AmountPart[][] = [];
    while (left.size) {
        const [root] = left.keys();
        const size = reachable(edges, root);
        const members = [...left.keys()].filter((u) => size.has(u));
        const total = members.reduce((sum, u) => sum + left.get(u)! * size.get(u)!, 0);
        members.forEach((u) => left.delete(u));
        result.push(expressAmount(total, members, size, preferredUnit, showAs));
    }
    return result;
}

const roundUpTo8ths = (q: number) => Math.ceil(q * 8 - 1e-6) / 8;

/** `total` (in root units) as one or two kitchen-friendly parts. */
function expressAmount(
    total: number,
    members: string[],
    size: UnitSizes,
    preferredUnit: string | null,
    showAs: ShowAsRule[] | null,
): AmountPart[] {
    const sizeOf = (u: string) => size.get(u)!;
    const qtyIn = (u: string) => total / sizeOf(u);
    if (preferredUnit != null && size.has(preferredUnit)) {
        return [{ qty: roundUpTo8ths(qtyIn(preferredUnit)), unit: preferredUnit }];
    }
    const shown = preferredUnit == null ? pickShowUnit(total, size, showAs) : null;
    if (shown != null) {
        const q = qtyIn(shown);
        return [{ qty: isNiceQuantity(q) ? q : roundUpTo8ths(q), unit: shown }];
    }

    const largestFirst = (us: string[]) => [...us].sort((a, b) => sizeOf(b) - sizeOf(a));
    const extra = members.some((u) => MEASURE_UNITS.includes(u))
        ? MEASURE_UNITS.filter((u) => size.has(u) && !members.includes(u))
        : [];
    // Units the recipes used come first, so butter stays in sticks rather than turning into cups.
    const candidates = [...largestFirst(members), ...largestFirst(extra)];

    // Counts ("2 eggs") can't be bought in halves.
    if (candidates.length === 1 && candidates[0] === '')
        return [{ qty: Math.ceil(qtyIn('') - 1e-6), unit: '' }];

    // One unit, if some unit gives a whole number or common fraction in its natural range.
    const single = candidates.find((u) => inRange(u, qtyIn(u)) && isNiceIn(u, qtyIn(u)));
    if (single != null) return [{ qty: qtyIn(single), unit: single }];

    // Two parts: a whole/quarter amount of one unit plus a nice remainder in a smaller one (1/2 cup + 1 tbsp).
    for (const u of candidates) {
        const q = qtyIn(u);
        const first = Math.floor(q * 4 + 1e-9) / 4;
        if (first <= 0 || !inRange(u, first) || !isNiceIn(u, first)) continue;
        const rest = total - first * sizeOf(u);
        if (rest <= total * 1e-6) continue;
        const v = largestFirst(candidates).find(
            (x) =>
                sizeOf(x) < sizeOf(u) &&
                inRange(x, rest / sizeOf(x)) &&
                isNiceIn(x, rest / sizeOf(x)),
        );
        if (v != null)
            return [
                { qty: first, unit: u },
                { qty: rest / sizeOf(v), unit: v },
            ];
    }

    // Otherwise round up (you can't buy a little less) in the first unit that reads naturally.
    const unit = candidates.find((u) => inRange(u, qtyIn(u))) ?? candidates[candidates.length - 1];
    return [{ qty: roundUpTo8ths(qtyIn(unit)), unit }];
}

/** How many groups `units` fall into under `conversions` (1 means they all combine). */
export function unitGroupCount(units: string[], conversions: Conversion[]): number {
    const edges = unitGraph(conversions);
    const left = new Set(units.map(normalizeUnit));
    let groups = 0;
    for (const u of [...left]) {
        if (!left.has(u)) continue;
        groups++;
        for (const reached of reachable(edges, u).keys()) left.delete(reached);
    }
    return groups;
}

const roundFactor = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * Conversions from the standard table that an ingredient needs but doesn't have: for units
 * it's used in that the table can relate (and its own list can't yet), add
 * "1 <largest unit> = n <unit>". Returns only the new conversions.
 */
export function knownConversionsFor(units: string[], existing: Conversion[] = []): Conversion[] {
    const standard = unitGraph(BUILTIN_CONVERSIONS);
    const added: Conversion[] = [];
    let pending = [...new Set(units.map(normalizeUnit))];
    while (pending.length) {
        const size = reachable(standard, pending[0]);
        const related = pending
            .filter((u) => size.has(u))
            .sort((a, b) => size.get(b)! - size.get(a)!);
        pending = pending.filter((u) => !size.has(u));
        const [largest, ...rest] = related;
        for (const u of rest) {
            if (reachable(unitGraph([...existing, ...added]), largest).has(u)) continue;
            added.push({
                qty: '1',
                unit: largest,
                equals: roundFactor(size.get(largest)! / size.get(u)!),
                toUnit: u,
            });
        }
    }
    return added;
}
