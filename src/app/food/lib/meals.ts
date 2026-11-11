import { Meal, MealPart, Recipe, RecipesById } from './model';
import { categoryOf } from './recipe';

// A planned meal is a main recipe plus any sides attached to it, or a takeout night named by
// us with no recipe. Takeout takes its day like any dinner but buys nothing and isn't
// scheduled for us.

/** The main and its sides as parts, for anything that counts ingredients. None for takeout. */
export const mealParts = (
    meal: Pick<Meal, 'recipeId' | 'takeout' | 'scale' | 'sides'>,
): MealPart[] =>
    meal.takeout || !meal.recipeId
        ? []
        : [{ recipeId: meal.recipeId, scale: meal.scale }, ...(meal.sides ?? [])];

/** What to call a planned meal: the takeout's name or the main recipe's. */
export const mealName = (
    meal: Pick<Meal, 'recipeId' | 'takeout'>,
    recipesById: RecipesById,
): string => meal.takeout ?? recipesById[meal.recipeId ?? '']?.name ?? meal.recipeId ?? '';

// The name a takeout night gets when none is typed.
export const TAKEOUT = 'Takeout';

/**
 * How much work the whole meal is: the main's effort, plus 1 when a side is real work in its
 * own right (effort 3 or more), capped at 5. Null when the main's effort isn't set.
 */
export function mealEffort(
    meal: Pick<Meal, 'recipeId' | 'sides'>,
    recipesById: RecipesById,
): number | null {
    const main = recipesById[meal.recipeId ?? '']?.effort;
    if (!main) return null;
    const hardSide = (meal.sides ?? []).some((s) => (recipesById[s.recipeId]?.effort ?? 0) >= 3);
    return Math.min(5, main + (hardSide ? 1 : 0));
}

/** Side recipes that go with a main, as listed on the main, skipping any that no longer exist. */
export const pairedSides = (recipe: Recipe | undefined, recipesById: RecipesById): Recipe[] =>
    (recipe?.pairsWith ?? []).map((id) => recipesById[id]).filter(Boolean);

/** Mains that list `sideId` among their pairings. */
export const mainsFor = (sideId: string, recipes: Recipe[]) =>
    recipes.filter((r) => (r.pairsWith ?? []).includes(sideId));

// Servings. A recipe's stated `servings` is often far off, so it can also record
// `trueServings` (what a batch really makes, as we eat it). Every dinner eats
// SERVINGS_PER_DINNER of them. A meal that makes more than one dinner's worth has leftover
// nights, which go on later days. Desserts aren't dinner, so a batch of cookies is one night
// however many it makes.

// How long cooked leftovers keep in the fridge.
export const LEFTOVER_DAYS = 4;

type Servings = Pick<Recipe, 'servings' | 'trueServings' | 'category'>;

/** What a batch really makes: the true count if set, else the stated one. Null when neither is known. */
export const realServings = (recipe: Servings | undefined): number | null =>
    recipe?.trueServings ?? recipe?.servings ?? null;

// Two of us eat every dinner.
export const SERVINGS_PER_DINNER = 2;

export interface MealServings {
    servings: number;
    perMeal: number;
    /** Dinners it covers, the cooking night included. */
    nights: number;
    leftovers: number;
    /** Servings beyond whole dinners (a lunch). */
    spare: number;
    /** True when working from the recipe's stated servings. */
    guessed: boolean;
}

/** How far one planned meal goes. Null when the recipe's servings aren't known. */
export function mealServings(
    meal: { scale?: number },
    recipe: Servings | undefined,
): MealServings | null {
    const per = SERVINGS_PER_DINNER;
    const batch = realServings(recipe);
    if (!batch || !recipe) return null;
    const servings = batch * (meal.scale ?? 1);
    const guessed = recipe.trueServings == null;
    if (categoryOf(recipe) === 'dessert')
        return { servings, perMeal: per, nights: 1, leftovers: 0, spare: 0, guessed };
    const nights = Math.max(1, Math.floor(servings / per + 1e-9));
    return {
        servings,
        perMeal: per,
        nights,
        leftovers: nights - 1,
        spare: Math.max(0, servings - nights * per),
        guessed,
    };
}

/** Leftover nights a meal makes that aren't on a day yet. */
export const leftoversToPlace = (
    meal: { scale?: number; leftovers?: string[] },
    recipe: Servings | undefined,
) => Math.max(0, (mealServings(meal, recipe)?.leftovers ?? 0) - (meal.leftovers?.length ?? 0));

/** A meal still to be made: on the plan, not takeout, neither cooked nor skipped. Only these need groceries. */
export const isUncooked = (meal: Meal) => !meal.takeout && !meal.cookedId && !meal.skipped;

/** A past, dated meal nobody has answered for yet. It shows "Cooked?" and leaves stock alone until answered. */
export const needsCookedAnswer = (meal: Meal, now: string) =>
    isUncooked(meal) && !!meal.date && meal.date < now;
