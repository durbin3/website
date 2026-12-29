import {
    ActiveIngredient,
    Category,
    IngredientLine,
    LineFacts,
    Recipe,
    RecipeIngredient,
    Registry,
} from './model';
import { formatQuantity, parseQuantity } from './quantity';

// What kind of recipe it is. Each has its own subtab on the Recipes page, and only mains
// are planned as meals (sides attach to them).
export const CATEGORIES: [Category, string][] = [
    ['main', 'Mains'],
    ['side', 'Sides'],
    ['breakfast', 'Breakfast'],
    ['dessert', 'Desserts'],
    ['drink', 'Drinks'],
];
export const categoryOf = (recipe: Pick<Recipe, 'category'>): Category =>
    CATEGORIES.some(([c]) => c === recipe.category) ? (recipe.category as Category) : 'main';

/**
 * The recipe as the UI works with it: each version also carries `item`, the ingredient's
 * current name. When saved, `item` is linked back to an id (see link.ts), so editing a
 * row's name picks a different ingredient rather than renaming one.
 */
export function withNames(recipe: Recipe, registry: Registry): Recipe {
    const name = (id: string | null) => (id ? (registry.ingredients[id]?.name ?? id) : '');
    const resolve = (v: IngredientLine | null) => v && { ...v, item: name(v.ingredientId) };
    return {
        ...recipe,
        ingredients: recipe.ingredients.map((i) => ({
            ...i,
            original: resolve(i.original),
            modified: resolve(i.modified),
        })),
    };
}

export function effectiveIngredient(ing: RecipeIngredient): IngredientLine | null {
    return ing.modified ?? ing.original;
}

/** Each row's effective line. `item` falls back to the registry id when names weren't filled in. */
export function activeIngredients(recipe: Pick<Recipe, 'ingredients'>): ActiveIngredient[] {
    return recipe.ingredients.flatMap((ing) => {
        const line = effectiveIngredient(ing);
        if (!line) return [];
        return [
            {
                ...line,
                item: line.item ?? line.ingredientId ?? '',
                id: ing.id,
                group: ing.group ?? '',
            },
        ];
    });
}

export function sameIngredient(
    a: Partial<IngredientLine> | null,
    b: Partial<IngredientLine> | null,
): boolean {
    const keys = ['quantity', 'unit', 'item', 'note'] as const;
    return keys.every((k) => String(a?.[k] ?? '').trim() === String(b?.[k] ?? '').trim());
}

export function slugify(text: unknown): string {
    return String(text ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** `base`, or `base-2`, `base-3`… if taken. */
export function freeId(base: string, taken: (id: string) => boolean): string {
    let id = base;
    for (let n = 2; taken(id); n++) id = `${base}-${n}`;
    return id;
}

/** A blank hand-made recipe. Its ingredients have no imported `original`. */
export function newRecipe(name: string, takenIds: Set<string>): Recipe {
    return {
        id: freeId(slugify(name) || 'recipe', (id) => takenIds.has(id)),
        name: name.trim(),
        source: '',
        servings: null,
        category: 'main',
        effort: null,
        prepMinutes: null,
        cookMinutes: null,
        tags: [],
        ingredients: [],
        steps: [],
        notes: '',
    };
}

export const capitalize = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** What the recipe list needs to know about these ingredients, stored on the recipe so the list loads without them. */
export function summarizeLines(ingredients: RecipeIngredient[]): LineFacts {
    const lines = activeIngredients({ ingredients });
    const isHandMade = !ingredients.some((ing) => ing.original);
    const changed = ingredients.filter((ing) => ing.modified || !ing.original);
    return {
        uses: [...new Set(lines.flatMap((line) => line.ingredientId ?? []))],
        isHandMade,
        // A hand-made recipe has nothing to compare against.
        changeCount: isHandMade ? 0 : changed.length,
        hasUnclearAmounts: lines.some((line) => unparsedQuantity(line.quantity)),
    };
}

/** The stored facts, or fresh ones for a recipe that hasn't been saved with them. */
export const lineFactsOf = (recipe: Recipe): LineFacts =>
    recipe.lineFacts ?? summarizeLines(recipe.ingredients);

/** Quantities that aren't numbers ("lil bit"), which the grocery list can't add up. */
export const unparsedQuantity = (q: unknown) =>
    !!String(q ?? '').trim() && parseQuantity(q) == null;

/** Prep plus cook time in minutes, or null when neither is set. */
export const totalMinutes = (recipe: Recipe): number | null =>
    recipe.prepMinutes == null && recipe.cookMinutes == null
        ? null
        : (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);

/** 95 → '1 hr 35 min'. */
export function formatMinutes(min: number | null): string {
    if (min == null) return '';
    const h = Math.floor(min / 60);
    const m = min % 60;
    return [h ? `${h} hr` : '', m || !h ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** Gaps worth fixing, as short labels: no steps, no servings, no effort, unreadable quantities. */
export function recipeIssues(recipe: Recipe): string[] {
    const issues: string[] = [];
    const hasSteps = recipe.stepCount ?? recipe.steps.some((step) => step.trim());
    if (!hasSteps) issues.push('no steps');
    if (!recipe.servings && !recipe.trueServings) issues.push('no servings');
    if (!recipe.effort) issues.push('no effort');
    if (lineFactsOf(recipe).hasUnclearAmounts) issues.push('unclear amounts');
    return issues;
}

/** A quantity string multiplied by `scale`, kept as written when it isn't a number. */
export function scaleQuantity(quantity: string, scale: number): string {
    if (scale === 1) return quantity;
    const n = parseQuantity(quantity);
    return n == null ? quantity : formatQuantity(n * scale);
}
