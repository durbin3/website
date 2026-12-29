import {
    CDK_DRAG_CONFIG,
    CdkDrag,
    CdkDropList,
    CdkDropListGroup,
    DragDropConfig,
} from '@angular/cdk/drag-drop';
import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { FoodActions } from '../data/actions';
import { Planning } from '../data/planning';
import { FoodStore, edit, put, remove } from '../data/store';
import { isSameValue } from '../data/tables';
import {
    CYCLE_DAYS,
    addDays,
    cycleStart,
    formatCycle,
    formatDay,
    formatShortDay,
    mealsForCycle,
    moveMeal,
} from '../lib/dates';
import {
    TAKEOUT,
    isUncooked,
    leftoversToPlace,
    mealEffort,
    mealName,
    mealServings,
    needsCookedAnswer,
    pairedSides,
} from '../lib/meals';
import { DayOverride, Meal, Recipe } from '../lib/model';
import { formatQuantity } from '../lib/quantity';
import { formatRating } from '../lib/ratings';
import { categoryOf, formatMinutes, totalMinutes } from '../lib/recipe';
import {
    CycleDay,
    buildRecommendation,
    cycleDays,
    cycleWarnings,
    freeDays,
    recommendationStillFits,
    suggestLeftovers,
} from '../lib/schedule';
import { EFFORT_LABELS } from '../lib/settings';
import { suggestMeals } from '../lib/suggest';
import { Toasts } from '../toasts/toasts';
import { Stars } from '../ui/stars';

/** A meal as a card shows it. */
interface Card {
    meal: Meal;
    name: string;
    /** "+ Rice" when it has sides. */
    sides: string;
    /** Short facts under the name. */
    facts: string[];
    effort: number | null;
    /** Effort is over what its day allows. */
    over: boolean;
    warnings: string[];
    /** Where the scheduler would put it, when it has no day. */
    suggested: string | null;
    /** A past meal nobody has answered for. */
    ask: boolean;
    cooked: boolean;
}

interface DayView {
    day: CycleDay;
    label: string;
    past: boolean;
    today: boolean;
    cards: Card[];
    /** Leftover nights eaten on this day. */
    leftovers: Card[];
    thaw: string[];
    /** A meal the scheduler suggests for this empty day. */
    suggestion: Card | null;
    /** A meal whose leftovers are suggested for this empty day. */
    leftoverSuggestion: Card | null;
}

/** What a dragged card stands for: the meal itself, or one night of its leftovers. */
interface Dragged {
    meal: Meal;
    /** Only for a leftover night: the day it is on, or null when it isn't on one yet. */
    leftoverOn?: string | null;
}

/** A drop from one list to another. Each list's data is its day, or null for the list beside the calendar. */
interface DropEvent {
    container: { data: string | null };
    previousContainer: { data: string | null };
    item: { data: Dragged };
}

const DRAG_CONFIG: DragDropConfig = {
    // On a phone, press and hold to drag, so that a swipe still scrolls the page.
    dragStartDelay: { touch: 250, mouse: 0 },
    // Keep the dragged card inside the dashboard, because the food colors are only defined there.
    previewContainer: 'parent',
    // Cards on a day have no order of their own.
    sortingDisabled: true,
};

/** One two-week cycle: the meals picked for it, and the day each is on. */
@Component({
    selector: 'food-plan',
    imports: [
        RouterLink,
        MatTooltipModule,
        NgTemplateOutlet,
        Stars,
        CdkDrag,
        CdkDropList,
        CdkDropListGroup,
    ],
    providers: [{ provide: CDK_DRAG_CONFIG, useValue: DRAG_CONFIG }],
    templateUrl: './plan.html',
    styleUrl: './plan.scss',
})
export class Plan {
    protected readonly store = inject(FoodStore);
    protected readonly planning = inject(Planning);
    protected readonly actions = inject(FoodActions);
    private readonly toasts = inject(Toasts);

    /** Suggestions compare every recipe's ingredients, so this needs all their amounts. */
    protected readonly loaded = this.store.need(() => [
        'amounts',
        'ingredients',
        'meals',
        'settings',
    ]);
    protected readonly efforts = [1, 2, 3, 4, 5];
    protected readonly effortLabels = EFFORT_LABELS;
    protected readonly formatDay = formatDay;
    protected readonly formatShortDay = formatShortDay;

    protected readonly cycle = this.planning.cycle;
    protected readonly range = computed(() => formatCycle(this.cycle()));
    protected readonly shopping = computed(() => formatDay(addDays(this.cycle(), -1)));
    protected readonly meals = computed(() => mealsForCycle(this.store.meals(), this.cycle()));
    protected readonly days = computed(() =>
        cycleDays(this.cycle(), this.store.settings(), this.store.days()),
    );

    private readonly context = computed(() => ({
        meals: this.meals(),
        days: this.days(),
        now: this.planning.now(),
        recipesById: this.store.recipesById(),
        registry: this.store.registry(),
        settings: this.store.settings(),
    }));

    /**
     * Which day each unplaced meal should go on. The saved answer is kept until something
     * other than following it changes, so suggestions don't jump around.
     */
    private readonly recommendation = computed(() => {
        const saved = this.store.suggestions()[this.cycle()];
        return recommendationStillFits(saved, this.context())
            ? saved
            : buildRecommendation(this.context());
    });
    private readonly warnings = computed(() => cycleWarnings(this.context()));
    private readonly leftoverDays = computed(() =>
        suggestLeftovers({
            ...this.context(),
            suggested: Object.values(this.recommendation().days).filter((d): d is string => !!d),
        }),
    );

    protected readonly cards = computed(() => {
        const recipes = this.store.recipesById();
        const budget = new Map(this.days().map((d) => [d.date, d.budget]));
        const now = this.planning.now();
        return this.meals().map((meal): Card => {
            const recipe = recipes[meal.recipeId ?? ''];
            const effort = mealEffort(meal, recipes);
            const servings = recipe ? mealServings(meal, recipe) : null;
            const minutes = recipe ? totalMinutes(recipe) : null;
            const allowed = meal.date ? budget.get(meal.date) : undefined;
            const suggested =
                meal.date || meal.takeout ? null : (this.recommendation().days[meal.id] ?? null);
            const facts = [
                minutes != null ? formatMinutes(minutes) : '',
                meal.scale !== 1 ? `×${formatQuantity(meal.scale)}` : '',
                servings && servings.nights > 1
                    ? `${servings.guessed ? '~' : ''}${servings.nights} dinners`
                    : '',
                !meal.date && !meal.takeout
                    ? suggested
                        ? `suggested ${formatShortDay(suggested)}`
                        : 'no free day'
                    : '',
                meal.date && allowed === null ? 'no-cook day' : '',
            ];
            return {
                meal,
                name: (meal.takeout ? '🥡 ' : '') + mealName(meal, recipes),
                sides: (meal.sides ?? [])
                    .map((s) => `+ ${recipes[s.recipeId]?.name ?? s.recipeId}`)
                    .join(' '),
                facts: facts.filter(Boolean),
                effort,
                over: effort != null && allowed != null && effort > allowed,
                warnings: this.warnings().byMeal[meal.id] ?? [],
                suggested,
                ask: needsCookedAnswer(meal, now),
                cooked: !!meal.cookedOn,
            };
        });
    });

    protected readonly unplaced = computed(() => this.cards().filter((c) => !c.meal.date));
    /** Placed meals that make more dinners than they have nights for. */
    protected readonly leftoversToPlace = computed(() =>
        this.cards().filter(
            (c) =>
                c.meal.date &&
                isUncooked(c.meal) &&
                leftoversToPlace(c.meal, this.store.recipesById()[c.meal.recipeId ?? '']) > 0,
        ),
    );

    protected readonly weeks = computed(() => {
        const now = this.planning.now();
        const cards = this.cards();
        const byId = new Map(cards.map((c) => [c.meal.id, c]));
        const views = this.days().map((day): DayView => {
            const onDay = cards.filter((c) => c.meal.date === day.date);
            const leftovers = cards.filter((c) => c.meal.leftovers?.includes(day.date));
            const empty = !onDay.length && !leftovers.length;
            const suggestedId = empty
                ? Object.entries(this.recommendation().days).find(([, d]) => d === day.date)?.[0]
                : undefined;
            const leftoverId = empty
                ? Object.entries(this.leftoverDays()).find(([, ds]) => ds.includes(day.date))?.[0]
                : undefined;
            return {
                day,
                label: formatDay(day.date),
                past: day.date < now,
                today: day.date === now,
                cards: onDay,
                leftovers,
                thaw: this.warnings().thaw[day.date] ?? [],
                suggestion: (suggestedId && byId.get(suggestedId)) || null,
                leftoverSuggestion: (leftoverId && byId.get(leftoverId)) || null,
            };
        });
        return [views.slice(0, 7), views.slice(7)];
    });

    protected readonly summary = computed(() => {
        const recipes = this.store.recipesById();
        const dinners = this.meals().reduce(
            (sum, m) =>
                sum + (m.takeout ? 1 : (mealServings(m, recipes[m.recipeId ?? ''])?.nights ?? 1)),
            0,
        );
        const toPlace = this.unplaced().length;
        return [
            `${this.meals().length} picked`,
            `${dinners} dinners`,
            toPlace ? `${toPlace} to place` : '',
        ]
            .filter(Boolean)
            .join(' · ');
    });

    /** Recipes that can be planned as a meal: everything but sides. */
    protected readonly mains = computed(() =>
        this.store.recipes().filter((r) => categoryOf(r) !== 'side'),
    );

    /** The top three meals to add, shown only while free days remain. */
    protected readonly suggestions = computed(() => {
        if (!freeDays(this.days(), this.meals(), this.planning.now()).length) return [];
        return suggestMeals({
            picked: this.meals().filter((m) => !m.takeout),
            recipes: this.store.recipes(),
            recipesById: this.store.recipesById(),
            registry: this.store.registry(),
            stock: this.store.stock(),
            cooked: this.store.cooked(),
            now: this.planning.now(),
            weights: this.store.settings().weights,
        })
            .slice(0, 3)
            .map((s) => ({
                recipe: s.recipe,
                reason: [
                    s.rating != null ? `★ ${formatRating(s.rating)}` : '',
                    s.shared.length ? `shares ${s.shared.slice(0, 3).join(', ')}` : '',
                    s.lastMade != null ? `made ${s.lastMade} days ago` : '',
                ]
                    .filter(Boolean)
                    .join(' · '),
            }));
    });

    // --- The open meal -------------------------------------------------------------------

    private readonly openId = signal<string | null>(null);
    protected readonly open = computed(
        () => this.cards().find((c) => c.meal.id === this.openId()) ?? null,
    );
    protected readonly openRecipe = computed(
        () => this.store.recipesById()[this.open()?.meal.recipeId ?? ''],
    );
    protected readonly openCooked = computed(
        () => this.store.cooked().find((c) => c.id === this.open()?.meal.id) ?? null,
    );
    protected readonly people = computed(() => this.store.settings().people);

    protected readonly openServings = computed(() => {
        const s =
            this.open() && this.openRecipe()
                ? mealServings(this.open()!.meal, this.openRecipe())
                : null;
        if (!s) return '';
        return `${s.servings} servings · ${s.guessed ? '~' : ''}${s.nights} dinner${s.nights === 1 ? '' : 's'}${s.spare ? ` · +${s.spare} spare` : ''}`;
    });

    /** Sides to offer: the main's pairings first, then every other side. */
    protected readonly sideChoices = computed(() => {
        const meal = this.open()?.meal;
        if (!meal || meal.takeout) return [];
        const has = new Set((meal.sides ?? []).map((s) => s.recipeId));
        const paired = pairedSides(this.openRecipe(), this.store.recipesById());
        const others = this.store
            .recipes()
            .filter((r) => categoryOf(r) === 'side' && !paired.includes(r));
        return [...paired, ...others].filter((r) => !has.has(r.id));
    });

    /** Days a leftover night could go on: after cooking, inside the cycle, with nothing on them. */
    protected readonly leftoverChoices = computed(() => {
        const meal = this.open()?.meal;
        return meal ? this.leftoverDaysFor(meal) : [];
    });

    private leftoverDaysFor(meal: Meal): string[] {
        const cookedOn = meal.date;
        if (!cookedOn) return [];
        const taken = new Set(
            this.meals().flatMap((m) => (m.date ? [m.date, ...(m.leftovers ?? [])] : [])),
        );
        return this.days()
            .map((d) => d.date)
            .filter((d) => d > cookedOn && !taken.has(d));
    }

    constructor() {
        // Keep the saved suggestion in step with what is shown.
        effect(() => {
            if (!this.loaded()) return;
            const cycle = this.cycle();
            const shown = this.recommendation();
            const saved = this.store.suggestions()[cycle];
            if (isSameValue(shown, saved) || (!saved && !this.meals().length)) return;
            untracked(() => void this.store.change(put('suggestion', cycle, shown)));
        });
    }

    // --- Changes ---------------------------------------------------------------------------

    protected move(cycles: number): void {
        this.planning.open(addDays(this.cycle(), cycles * CYCLE_DAYS));
        this.openId.set(null);
    }

    protected show(card: Card | null): void {
        this.openId.set(card && card.meal.id !== this.openId() ? card.meal.id : null);
    }

    protected add(input: HTMLInputElement): void {
        const wanted = input.value.trim().toLowerCase();
        const recipe = this.mains().find((r) => r.name.toLowerCase() === wanted);
        if (!recipe) return this.toasts.error(wanted ? 'No recipe by that name' : 'Pick a recipe');
        this.addRecipe(recipe);
        input.value = '';
    }

    protected addRecipe(recipe: Recipe): void {
        const meal = this.actions.addMeal(recipe);
        // A main with pairings opens, so its sides can be picked.
        if (recipe.pairsWith?.length) this.openId.set(meal.id);
    }

    protected addTakeout(input: HTMLInputElement): void {
        const meal: Meal = {
            id: crypto.randomUUID(),
            takeout: input.value.trim() || TAKEOUT,
            cycle: this.cycle(),
            date: null,
            scale: 1,
        };
        void this.store.change(put('meal', meal.id, meal));
        input.value = '';
        this.openId.set(meal.id);
    }

    private change(meal: Meal, update: (m: Meal) => Meal): void {
        void this.store.change(edit<Meal>('meal', meal.id, (m) => m && update(m)));
    }

    /** Put a meal on a day (null: take it off). Its leftover nights move with it. */
    protected place(meal: Meal, date: string | null): void {
        const cycle = date ? cycleStart(this.store.settings().cycleStart, date) : meal.cycle;
        this.change(meal, (m) => ({ ...moveMeal(m, date, cycle), cycle }));
    }

    /** A meal can go on any day. A leftover night needs an empty day after its meal is cooked. */
    protected readonly canDrop = (
        drag: CdkDrag<Dragged>,
        target: CdkDropList<string | null>,
    ): boolean => {
        const { meal, leftoverOn } = drag.data;
        const isLeftover = leftoverOn !== undefined;
        return !isLeftover || !target.data || this.leftoverDaysFor(meal).includes(target.data);
    };

    /** A card was dropped on a day, or on the list beside the calendar, which takes it off its day. */
    protected drop({ container, previousContainer, item }: DropEvent): void {
        if (container === previousContainer) return;
        const { meal, leftoverOn } = item.data;
        const date = container.data;
        if (leftoverOn === undefined) this.place(meal, date);
        else this.moveLeftover(meal, leftoverOn, date);
    }

    /** Move a leftover night between days. Null means it isn't on a day. */
    private moveLeftover(meal: Meal, from: string | null, to: string | null): void {
        this.change(meal, (m) => {
            const others = (m.leftovers ?? []).filter((d) => d !== from);
            return { ...m, leftovers: to ? [...others, to].sort() : others };
        });
    }

    /** Put every unplaced meal on its suggested day. */
    protected placeAll(): void {
        const moves = this.unplaced().filter((c) => c.suggested);
        const { undo } = this.store.undoable(
            ...moves.map((c) =>
                edit<Meal>('meal', c.meal.id, (m) => m && moveMeal(m, c.suggested, c.meal.cycle)),
            ),
        );
        this.toasts.show(`Placed ${moves.length}`, { undo });
    }

    protected setScale(meal: Meal, text: string): void {
        const scale = Number(text);
        if (scale > 0 && scale !== meal.scale) this.change(meal, (m) => ({ ...m, scale }));
    }

    protected addSide(meal: Meal, recipeId: string): void {
        // A side starts at the meal's scale.
        if (recipeId)
            this.change(meal, (m) => ({
                ...m,
                sides: [...(m.sides ?? []), { recipeId, scale: m.scale }],
            }));
    }

    protected removeSide(meal: Meal, recipeId: string): void {
        this.change(meal, (m) => ({
            ...m,
            sides: (m.sides ?? []).filter((s) => s.recipeId !== recipeId),
        }));
    }

    protected addLeftover(meal: Meal, date: string): void {
        if (date)
            this.change(meal, (m) => ({ ...m, leftovers: [...(m.leftovers ?? []), date].sort() }));
    }

    protected removeLeftover(meal: Meal, date: string): void {
        this.change(meal, (m) => ({
            ...m,
            leftovers: (m.leftovers ?? []).filter((d) => d !== date),
        }));
    }

    protected rename(meal: Meal, name: string): void {
        if (name.trim()) this.change(meal, (m) => ({ ...m, takeout: name.trim() }));
    }

    protected removeMeal(card: Card): void {
        const { undo } = this.store.undoable(remove('meal', card.meal.id));
        this.openId.set(null);
        this.toasts.show(`Removed ${card.name}`, { undo });
    }

    protected cook(meal: Meal): void {
        if (meal.recipeId && meal.date) {
            this.actions.cook(
                { recipeId: meal.recipeId, date: meal.date, scale: meal.scale, sides: meal.sides },
                meal,
            );
        }
    }

    /** One date's change from its weekday's usual. Matching the usual again clears it. */
    protected setDay(day: CycleDay, change: DayOverride): void {
        void this.store.change(edit<DayOverride>('day', day.date, (d) => ({ ...d, ...change })));
    }

    protected resetDay(day: CycleDay): void {
        void this.store.change(remove('day', day.date));
    }

    protected clear(): void {
        // What was actually cooked stays: it is history.
        const meals = this.meals().filter((m) => !m.cookedOn);
        const { undo } = this.store.undoable(...meals.map((m) => remove('meal', m.id)));
        this.toasts.show('Cleared', { undo });
    }

    protected nameOf(recipeId: string): string {
        return this.store.recipesById()[recipeId]?.name ?? recipeId;
    }
}
