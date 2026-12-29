import { Location } from '@angular/common';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { FoodActions } from '../data/actions';
import { Planning } from '../data/planning';
import { FoodStore, Need } from '../data/store';
import { formatDay } from '../lib/dates';
import { mainsFor, mealServings, pairedSides } from '../lib/meals';
import { formatRating, recentCooked, recipeRatings } from '../lib/ratings';
import { categoryOf, formatMinutes, recipeIssues, totalMinutes } from '../lib/recipe';
import { EFFORT_LABELS } from '../lib/settings';
import { Stars } from '../ui/stars';
import { RecipeBody } from './recipe-body';

const SCALES = [0.5, 1, 1.5, 2, 3];

/** A recipe laid out for cooking from. */
@Component({
    selector: 'food-recipe-view',
    imports: [RouterLink, MatTooltipModule, RecipeBody, Stars],
    templateUrl: './recipe-view.html',
    styleUrl: './recipe-view.scss',
})
export class RecipeView {
    protected readonly store = inject(FoodStore);
    private readonly planning = inject(Planning);
    private readonly actions = inject(FoodActions);
    private readonly router = inject(Router);
    private readonly location = inject(Location);

    /** From the route: /food/recipe/:id */
    readonly id = input.required<string>();

    protected readonly scales = SCALES;
    protected readonly scale = signal(1);
    protected readonly formatDay = formatDay;
    protected readonly formatRating = formatRating;

    /** This recipe and its paired sides in full. The recipe list is for the mains a side goes with. */
    protected readonly loaded = this.store.need(() => [
        'recipes',
        'ingredients',
        'meals',
        'settings',
        `recipe:${this.id()}`,
        ...(this.recipe()?.pairsWith ?? []).map((id): Need => `recipe:${id}`),
    ]);
    protected readonly recipe = computed(() =>
        this.store.has(`recipe:${this.id()}`) ? this.store.recipesById()[this.id()] : undefined,
    );
    protected readonly isSide = computed(
        () => !!this.recipe() && categoryOf(this.recipe()!) === 'side',
    );
    protected readonly issues = computed(() => (this.recipe() ? recipeIssues(this.recipe()!) : []));
    protected readonly sides = computed(() =>
        pairedSides(this.recipe(), this.store.recipesById()).filter((side) =>
            this.store.has(`recipe:${side.id}`),
        ),
    );
    protected readonly goesWith = computed(() =>
        this.isSide() ? mainsFor(this.id(), this.store.recipes()) : [],
    );
    protected readonly people = computed(() => this.store.settings().people);

    protected readonly effort = computed(() => {
        const effort = this.recipe()?.effort;
        return effort ? `Effort ${effort}/5 (${EFFORT_LABELS[effort]})` : '';
    });

    protected readonly time = computed(() => {
        const recipe = this.recipe();
        const total = recipe ? totalMinutes(recipe) : null;
        if (total == null || !recipe) return '';
        const parts = [
            recipe.prepMinutes && `${recipe.prepMinutes} prep`,
            recipe.cookMinutes && `${recipe.cookMinutes} cook`,
        ];
        const detail = parts.filter(Boolean).join(' + ');
        return (
            formatMinutes(total) + (recipe.prepMinutes && recipe.cookMinutes ? ` (${detail})` : '')
        );
    });

    /** "6 servings = 3 dinners" at the chosen scale; "~" when working from the recipe's stated count. */
    protected readonly makes = computed(() => {
        const s = mealServings({ scale: this.scale() }, this.recipe());
        if (!s) return '';
        const dinners = `${s.guessed ? '~' : ''}${s.nights} dinner${s.nights === 1 ? '' : 's'}`;
        return `${s.servings} servings = ${dinners}${s.spare ? `, +${s.spare} spare` : ''}`;
    });

    protected readonly planned = computed(() => {
        const now = this.planning.now();
        return this.store
            .meals()
            .filter(
                (m) =>
                    m.recipeId === this.id() &&
                    !m.cookedOn &&
                    !m.skipped &&
                    m.date &&
                    m.date >= now,
            )
            .map((m) => m.date!)
            .sort();
    });

    protected readonly ratings = computed(() => recipeRatings(this.store.cooked(), this.id()));
    /** The time it was made this week, which a rating given here goes on. */
    protected readonly recent = computed(() =>
        recentCooked(this.store.cooked(), this.id(), this.planning.now()),
    );

    constructor() {
        const title = inject(Title);
        effect(() => {
            const recipe = this.recipe();
            if (recipe) title.setTitle(`${recipe.name} · Food Dashboard`);
        });
    }

    /** Back to the library as it was left (its filters are in the URL), or to its front page. */
    protected back(): void {
        if (this.router.lastSuccessfulNavigation()?.previousNavigation) this.location.back();
        else void this.router.navigateByUrl('/food');
    }

    protected addToPlan(): void {
        this.actions.addMeal(this.recipe()!, this.scale());
    }

    protected setServings(text: string): void {
        const n = Number(text);
        this.actions.setTrueServings(this.id(), text.trim() && n > 0 ? n : null);
    }

    /** Not made this week: record it as made today, which also takes its ingredients out of stock. */
    protected cookedToday(): void {
        this.actions.cook({ recipeId: this.id(), date: this.planning.now(), scale: this.scale() });
    }

    protected rate(person: string, score: number): void {
        const recent = this.recent();
        if (recent) this.actions.rate(recent.id, person, score);
    }

    protected note(text: string): void {
        const recent = this.recent();
        if (recent && text.trim() !== (recent.ratingNote ?? ''))
            this.actions.rateNote(recent.id, text);
    }
}
