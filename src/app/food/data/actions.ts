import { Injectable, inject } from '@angular/core';
import { mealParts } from '../lib/meals';
import { Meal, MealPart, Recipe, StockChange } from '../lib/model';
import { cookingChanges } from '../lib/stock';
import { Toasts } from '../toasts/toasts';
import { Planning } from './planning';
import { Change, FoodStore, edit, editStock, put } from './store';

const newId = () => crypto.randomUUID();

/** A stock change as a store change, on the ingredient the stock belongs to. */
export function stockEdit({ stockId, before, after }: StockChange): Change {
    const { ingredientId, ...entry } = (after ?? before)!;
    return editStock(ingredientId, (entries) => {
        if (!after) return entries.filter((e) => e.id !== stockId);
        const isListed = entries.some((e) => e.id === stockId);
        return isListed ? entries.map((e) => (e.id === stockId ? entry : e)) : [...entries, entry];
    });
}

/** Things more than one screen does, each as one save with an Undo. */
@Injectable({ providedIn: 'root' })
export class FoodActions {
    private readonly store = inject(FoodStore);
    private readonly planning = inject(Planning);
    private readonly toasts = inject(Toasts);

    /** Pick a recipe for the cycle being planned, not on a day yet. */
    addMeal(recipe: Recipe, scale = 1): Meal {
        const meal: Meal = {
            id: newId(),
            recipeId: recipe.id,
            cycle: this.planning.cycle(),
            date: null,
            scale,
        };
        const { undo } = this.store.undoable(put('meal', meal.id, meal));
        this.toasts.show(`Added ${recipe.name}`, {
            undo,
            link: { label: 'Pick a day', to: '/food/plan' },
        });
        return meal;
    }

    /**
     * Record that something was made, and take its ingredients out of stock at the scale it was
     * made, sides included. Undo puts the amounts back.
     *
     * @param meal The plan meal to mark cooked. Without one, a meal is added that is only history.
     */
    cook(
        made: { recipeId: string; date: string; scale: number; sides?: MealPart[] },
        meal?: Meal,
    ): void {
        const parts = mealParts(made);
        const stockChanges = cookingChanges(
            parts,
            this.store.recipesById(),
            this.store.registry(),
            this.store.stock(),
        );
        const { undo } = this.store.undoable(
            meal ? this.markCooked(meal.id, made.date) : this.addCooked(made),
            ...stockChanges.map(stockEdit),
        );
        const name = this.store.recipesById()[made.recipeId]?.name ?? 'Meal';
        this.toasts.show(`${name} cooked`, { undo });
    }

    private markCooked(mealId: string, date: string): Change {
        return edit<Meal>('meal', mealId, (meal) => {
            if (!meal) return meal;
            const { skipped: _, ...rest } = meal;
            return { ...rest, cookedOn: date };
        });
    }

    private addCooked(made: { recipeId: string; date: string; scale: number }): Change {
        const meal: Meal = {
            id: newId(),
            recipeId: made.recipeId,
            cycle: this.planning.cycle(),
            date: made.date,
            scale: made.scale,
            cookedOn: made.date,
            isUnplanned: true,
        };
        return put('meal', meal.id, meal);
    }

    /**
     * Mark a meal as not cooked after all, which also drops its ratings. On hand stays as it is:
     * only the Undo offered right after cooking puts the ingredients back.
     */
    uncook(meal: Meal): void {
        const { undo } = this.store.undoable(
            edit<Meal>('meal', meal.id, (m) => {
                if (!m) return m;
                const { cookedOn: _, ratings: __, ratingNote: ___, ...rest } = m;
                return rest;
            }),
        );
        this.toasts.show('Not cooked', { undo });
    }

    /** A past meal that wasn't made. It never touches stock. */
    skip(meal: Meal): void {
        const { undo } = this.store.undoable(
            edit<Meal>('meal', meal.id, (m) => m && { ...m, skipped: true }),
        );
        this.toasts.show('Skipped', { undo });
    }

    /** One person's score for a time it was made. Giving the same score again clears it. */
    rate(mealId: string, person: string, score: number): void {
        void this.store.change(
            edit<Meal>('meal', mealId, (c) => {
                if (!c) return c;
                const ratings = { ...c.ratings };
                if (ratings[person] === score) delete ratings[person];
                else ratings[person] = score;
                return { ...c, ratings };
            }),
        );
    }

    rateNote(mealId: string, note: string): void {
        void this.store.change(
            edit<Meal>('meal', mealId, (c) => {
                if (!c) return c;
                const { ratingNote: _, ...rest } = c;
                return note.trim() ? { ...rest, ratingNote: note.trim() } : rest;
            }),
        );
    }

    /** What a batch really makes at our portions; null goes back to the recipe's stated servings. */
    setTrueServings(recipeId: string, servings: number | null): void {
        void this.store.change(
            edit<Recipe>('recipe', recipeId, (r) => {
                if (!r) return r;
                const { trueServings: _, ...rest } = r;
                return servings ? { ...rest, trueServings: servings } : rest;
            }),
        );
    }
}
