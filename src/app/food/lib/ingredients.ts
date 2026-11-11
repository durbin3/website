// Ingredient registry helpers. See IngredientInfo in model.ts for the fields.
import { IngredientInfo } from './model';

/** Where things are in the store, in the order the grocery list shows them. */
export const STORE_SECTIONS: [string, string][] = [
    ['produce', 'Produce'],
    ['meat', 'Meat & seafood'],
    ['dairy', 'Dairy & eggs'],
    ['bakery', 'Bakery'],
    ['frozen', 'Frozen'],
    ['canned', 'Canned & jarred'],
    ['dry', 'Pasta, rice & grains'],
    ['baking', 'Baking'],
    ['spices', 'Spices'],
    ['condiments', 'Oils, sauces & condiments'],
    ['snacks', 'Snacks'],
    ['drinks', 'Drinks'],
    ['other', 'Other'],
];
const SECTION_LABELS: Record<string, string> = Object.fromEntries(STORE_SECTIONS);
export const sectionLabel = (key: string | null | undefined): string | null =>
    SECTION_LABELS[key ?? ''] ?? null;
const SECTION_ORDER: Record<string, number> = Object.fromEntries(
    STORE_SECTIONS.map(([k], i) => [k, i]),
);

export interface SectionGroup<T> {
    key: string;
    label: string;
    lines: T[];
}

/**
 * Lines grouped by store section, in store order. Lines without a section (or an unknown
 * one) go with Other, at the end.
 */
export function bySection<T extends { section?: string | null }>(lines: T[]): SectionGroup<T>[] {
    const groups = new Map<string, T[]>();
    for (const l of lines) {
        const key = l.section && SECTION_LABELS[l.section] ? l.section : 'other';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(l);
    }
    return [...groups]
        .sort(([a], [b]) => SECTION_ORDER[a] - SECTION_ORDER[b])
        .map(([key, lines]) => ({ key, label: SECTION_LABELS[key], lines }));
}

/** An entry in its current shape: the old "buy as" unit becomes `purchase` without an amount. */
export function normalizeIngredient(info: IngredientInfo & { buyUnit?: string }): IngredientInfo {
    const { buyUnit, ...rest } = info;
    if (buyUnit == null || rest.purchase) return rest;
    return { ...rest, purchase: { unit: buyUnit } };
}
