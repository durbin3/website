// Ranks recipes to add to a cycle, given the meals already picked:
//
//   score = rating − cost × things to buy that aren't already being bought
//                  − variety × likeness to meals already picked
//                  − recency × made recently
//
// "Things to buy" counts each new ingredient (or, for ingredients sold in packs, each extra
// pack). Staples, ingredients left off the list, and anything already covered by stock or by
// leftovers from packs being bought anyway cost nothing, which is what favours meals
// sharing ingredients.

import { Cooked, Meal, Recipe, RecipesById, Registry, StockItem, Weights } from './model';
import { computeNeeds } from './needs';
import { daysSinceMade, recipeRatings } from './ratings';
import { activeIngredients, categoryOf } from './recipe';
import { PROTEINS } from './schedule';

// An unrated recipe counts as middling, so new recipes still get suggested.
const UNRATED = 3;

type Picked = Pick<Meal, 'id' | 'recipeId' | 'takeout' | 'scale' | 'sides'>;

/** What buying for `meals` costs: units per ingredient, where a unit is one ingredient, or one pack. */
function purchases(
    meals: Picked[],
    recipesById: RecipesById,
    registry: Registry,
    stock: StockItem[],
): Record<string, number> {
    const out: Record<string, number> = {};
    for (const n of computeNeeds(meals, recipesById, registry, stock)) {
        if (n.staple || n.notListed || n.haveStaple) continue;
        if (n.math) {
            if (n.math.buyQty > 0) out[n.id] = n.math.packs ?? 1;
        } else out[n.id] = 1;
    }
    return out;
}

const proteinsOf = (recipe: Recipe | undefined) =>
    new Set((recipe?.tags ?? []).filter((t) => PROTEINS.has(t)));

export interface SuggestInput {
    /** The cycle's meals so far. */
    picked: Picked[];
    recipes: Recipe[];
    recipesById: RecipesById;
    registry: Registry;
    stock: StockItem[];
    cooked: Cooked[];
    now: string;
    weights?: Partial<Pick<Weights, 'cost' | 'variety' | 'recency'>>;
}

export interface MealSuggestion {
    recipe: Recipe;
    score: number;
    rating: number | null;
    /** Extra things to buy if this is added. */
    extra: number;
    /** Names of ingredients it uses that are being bought anyway. */
    shared: string[];
    sameProtein: number;
    /** Days since it was last made, or null. */
    lastMade: number | null;
}

/**
 * Mains not yet picked, ranked best first for adding to `picked`. A recipe already in the
 * cycle would cost nothing extra to make twice, so it's left out rather than suggested
 * again; it can still be added by hand.
 */
export function suggestMeals({
    picked,
    recipes,
    recipesById,
    registry,
    stock,
    cooked,
    now,
    weights,
}: SuggestInput): MealSuggestion[] {
    const w = { cost: 1, variety: 1, recency: 1, ...weights };
    const base = purchases(picked, recipesById, registry, stock);
    const pickedRecipes = picked.map((m) => recipesById[m.recipeId ?? '']).filter(Boolean);
    const pickedIds = new Set(picked.map((m) => m.recipeId));

    return recipes
        .filter((r) => categoryOf(r) === 'main' && !pickedIds.has(r.id))
        .map((recipe) => {
            const trial = purchases(
                [...picked, { id: 'trial', recipeId: recipe.id, scale: 1 }],
                recipesById,
                registry,
                stock,
            );
            let extra = 0;
            for (const [id, units] of Object.entries(trial))
                extra += Math.max(0, units - (base[id] ?? 0));
            // Ingredients this recipe uses that are being bought anyway.
            const uses = new Set(activeIngredients(recipe).map((i) => i.ingredientId ?? ''));
            const shared = [...uses]
                .filter((id) => base[id] > 0)
                .map((id) => registry.ingredients[id]?.name ?? id);
            const rating = recipeRatings(cooked, recipe.id).average;
            const proteins = proteinsOf(recipe);
            const sameProtein = pickedRecipes.filter((r) =>
                [...proteinsOf(r)].some((p) => proteins.has(p)),
            ).length;
            const since = daysSinceMade(cooked, recipe.id, now);
            // Made within the last two weeks counts fully, fading out over the two weeks after.
            const recent = since == null ? 0 : Math.max(0, Math.min(1, (28 - since) / 14));
            const score =
                (rating ?? UNRATED) -
                w.cost * extra -
                w.variety * 0.5 * sameProtein -
                w.recency * 2 * recent;
            return { recipe, score, rating, extra, shared, sameProtein, lastMade: since };
        })
        .sort((a, b) => b.score - a.score || a.recipe.name.localeCompare(b.recipe.name));
}

/**
 * Pick meals one at a time, each the best given those before it, until they cover `count`
 * dinners. `nights(recipeId)` is how many dinners one batch covers, leftovers included
 * (default 1). Returns recipe ids in order.
 */
export function fillCycle({
    picked,
    count,
    nights = () => 1,
    ...rest
}: SuggestInput & { count: number; nights?: (recipeId: string) => number }): string[] {
    const chosen: string[] = [];
    let meals = picked;
    for (let i = 0, covered = 0; covered < count; i++) {
        const [best] = suggestMeals({ picked: meals, ...rest });
        if (!best) break;
        chosen.push(best.recipe.id);
        covered += nights(best.recipe.id);
        meals = [...meals, { id: `fill-${i}`, recipeId: best.recipe.id, scale: 1 }];
    }
    return chosen;
}
