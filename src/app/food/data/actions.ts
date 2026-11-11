import { Injectable, inject } from '@angular/core';
import { mealParts } from '../lib/meals';
import { Cooked, Meal, MealPart, Recipe, StockChange } from '../lib/model';
import { cookingChanges, reverseStockChanges } from '../lib/stock';
import { Toasts } from '../toasts/toasts';
import { Planning } from './planning';
import { Change, FoodStore, edit, put, remove } from './store';

const newId = () => crypto.randomUUID();

/** A stock change as a store change. */
export const stockChange = (c: StockChange): Change =>
    c.after ? put('stock', c.stockId, c.after) : remove('stock', c.stockId);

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
     * Record that something was made: a history entry, with its ingredients taken out of
     * stock at the scale it was made, sides included. For a plan meal, pass the meal so it is
     * marked cooked. Undo puts the amounts back.
     */
    cook(
        made: { recipeId: string; date: string; scale: number; sides?: MealPart[] },
        meal?: Meal,
    ): Cooked {
        const parts = mealParts(made);
        const stockChanges = cookingChanges(
            parts,
            this.store.recipesById(),
            this.store.registry(),
            this.store.stock(),
        );
        const cooked: Cooked = {
            id: newId(),
            recipeId: made.recipeId,
            date: made.date,
            scale: made.scale,
            ...(made.sides?.length ? { sides: made.sides } : {}),
            ...(meal ? { mealId: meal.id } : {}),
            ...(stockChanges.length ? { stockChanges } : {}),
        };
        const { undo } = this.store.undoable(
            put('cooked', cooked.id, cooked),
            ...stockChanges.map(stockChange),
            ...(meal
                ? [
                      edit<Meal>('meal', meal.id, (m) => {
                          if (!m) return m;
                          const { skipped: _, ...rest } = m;
                          return { ...rest, cookedId: cooked.id };
                      }),
                  ]
                : []),
        );
        const name = this.store.recipesById()[made.recipeId]?.name ?? 'Meal';
        this.toasts.show(`${name} cooked`, { undo });
        return cooked;
    }

    /**
     * Take back "cooked": the history entry goes, and what cooking took returns to stock.
     * Refused if that stock has been edited since, so a later correction is never overwritten.
     */
    uncook(meal: Meal): void {
        const cooked = this.store.cooked().find((c) => c.id === meal.cookedId);
        if (!cooked) return;
        const back = reverseStockChanges(this.store.stock(), cooked.stockChanges ?? []);
        if (!back) return this.toasts.error('On hand has changed since, so it can’t be undone');
        void this.store.change(
            remove('cooked', cooked.id),
            ...back.map(stockChange),
            edit<Meal>('meal', meal.id, (m) => {
                if (!m) return m;
                const { cookedId: _, ...rest } = m;
                return rest;
            }),
        );
    }

    /** A past meal that wasn't made. It never touches stock. */
    skip(meal: Meal): void {
        const { undo } = this.store.undoable(
            edit<Meal>('meal', meal.id, (m) => m && { ...m, skipped: true }),
        );
        this.toasts.show('Skipped', { undo });
    }

    /** One person's score for a time it was made. Giving the same score again clears it. */
    rate(cookedId: string, person: string, score: number): void {
        void this.store.change(
            edit<Cooked>('cooked', cookedId, (c) => {
                if (!c) return c;
                const ratings = { ...c.ratings };
                if (ratings[person] === score) delete ratings[person];
                else ratings[person] = score;
                return { ...c, ratings };
            }),
        );
    }

    rateNote(cookedId: string, note: string): void {
        void this.store.change(
            edit<Cooked>('cooked', cookedId, (c) => {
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
