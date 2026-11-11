// Small builders for the rule specs.
import { ActiveIngredient, Cooked, Meal, Recipe, RecipeIngredient, RecipesById } from './model';

export const CYCLE = '2026-10-26';

/** A recipe ingredient row whose row id is its registry id. */
export const row = (id: string, quantity: string, unit = ''): RecipeIngredient => ({
    id,
    group: '',
    original: { quantity, unit, ingredientId: id, note: '' },
    modified: null,
});

export const recipe = (
    id: string,
    ingredients: RecipeIngredient[] = [],
    extra: Partial<Recipe> = {},
): Recipe => ({
    id,
    name: id,
    ingredients,
    steps: [],
    ...extra,
});

export const byId = (recipes: Recipe[]): RecipesById =>
    Object.fromEntries(recipes.map((r) => [r.id, r]));

export const meal = (
    id: string,
    recipeId: string,
    date: string | null = null,
    extra: Partial<Meal> = {},
): Meal => ({
    id,
    recipeId,
    cycle: CYCLE,
    date,
    scale: 1,
    ...extra,
});

export const cooked = (
    id: string,
    recipeId: string,
    date: string,
    ratings?: Record<string, number>,
): Cooked => ({
    id,
    recipeId,
    date,
    scale: 1,
    ...(ratings ? { ratings } : {}),
});

/** An effective ingredient line, as the step rules take them. */
export const line = (
    id: string,
    quantity: string,
    unit: string,
    item: string,
    extra: Partial<ActiveIngredient> = {},
): ActiveIngredient => ({
    id,
    quantity,
    unit,
    item,
    note: '',
    group: '',
    ingredientId: null,
    ...extra,
});
