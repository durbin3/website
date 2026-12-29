import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { stockEdit } from '../data/actions';
import { MAX_ROWS_PER_SAVE } from '../data/backend';
import { Planning } from '../data/planning';
import { Change, FoodStore, Need, put, remove } from '../data/store';
import { CYCLE_DAYS, addDays, formatCycle, formatDay, mealsForCycle } from '../lib/dates';
import { GroceryLine, buildGroceryList } from '../lib/grocery';
import { STORE_SECTIONS, bySection } from '../lib/ingredients';
import { isUncooked, mealName, mealParts } from '../lib/meals';
import { GroceryExtra, Tick } from '../lib/model';
import { formatQuantity } from '../lib/quantity';
import { cycleDays, cycleWarnings } from '../lib/schedule';
import { shoppingChanges } from '../lib/stock';
import { Toasts } from '../toasts/toasts';

/** One line of the list: something the meals need, or a free-form item. */
interface Line {
    /** The ingredient id, or the extra's id. */
    id: string;
    name: string;
    amount: string;
    /** What the amount is made of and which recipes it is for; shown as a tooltip. */
    detail: string;
    section: string | null;
    ticked: boolean;
    extra?: GroceryExtra;
    need?: GroceryLine;
}

/**
 * The grocery list for one shopping trip: what the cycle's meals still to be made need,
 * minus what is in the house, plus anything added by name. A tick means "in the cart" and is
 * shared, so both phones see it.
 */
@Component({
    selector: 'food-grocery',
    imports: [RouterLink, MatTooltipModule, NgTemplateOutlet],
    templateUrl: './grocery.html',
    styleUrl: './grocery.scss',
})
export class Grocery {
    protected readonly store = inject(FoodStore);
    protected readonly planning = inject(Planning);
    private readonly toasts = inject(Toasts);

    /** The recipes to shop for are known once the meals are loaded. */
    protected readonly loaded = this.store.need(() => [
        'settings',
        'ingredients',
        'meals',
        // Which trip it is depends on the settings.
        ...(this.store.has('settings') ? [`trip:${this.cycle()}` as Need] : []),
        ...this.recipeNeeds(),
    ]);
    private readonly recipeNeeds = computed((): Need[] => {
        const recipeIds = this.meals().flatMap((meal) =>
            mealParts(meal).map((part) => part.recipeId),
        );
        return [...new Set(recipeIds)].map((id): Need => `recipe:${id}`);
    });

    protected readonly sections = STORE_SECTIONS;
    protected readonly cycle = this.planning.cycle;
    protected readonly range = computed(() => formatCycle(this.cycle()));
    protected readonly shopping = computed(() => formatDay(addDays(this.cycle(), -1)));

    /** The cycle's meals still to be made. Cooked, skipped and takeout nights need nothing. */
    private readonly meals = computed(() =>
        mealsForCycle(this.store.meals(), this.cycle()).filter(isUncooked),
    );

    protected readonly fromMeals = computed(() => {
        const recipes = this.store.recipesById();
        return this.meals()
            .slice()
            .sort((a, b) => (a.date ?? '9').localeCompare(b.date ?? '9'))
            .map((m) => ({
                id: m.id,
                date: m.date ? formatDay(m.date) : 'No day',
                name: [
                    mealName(m, recipes),
                    ...(m.sides ?? []).map((s) => recipes[s.recipeId]?.name ?? ''),
                ].join(' + '),
                scale: m.scale === 1 ? '' : `×${formatQuantity(m.scale)}`,
            }));
    });

    private readonly list = computed(() =>
        buildGroceryList(
            this.meals(),
            this.store.recipesById(),
            this.store.registry(),
            this.store.stock(),
        ),
    );
    private readonly extras = computed(() =>
        this.store.extras().filter((e) => e.cycle === this.cycle()),
    );
    private readonly ticks = computed(
        () =>
            new Map(
                this.store
                    .ticks()
                    .filter((t) => t.cycle === this.cycle())
                    .map((t) => [t.line, t]),
            ),
    );

    private toLine(need: GroceryLine): Line {
        const detail = [need.detail, need.sources.join(', ')].filter(Boolean).join(' · ');
        // A tick is for the amount it was made at: if the amount changes, it no longer counts.
        const ticked = this.ticks().get(need.id)?.amount === need.amount;
        return {
            id: need.id,
            name: need.name,
            amount: need.amount,
            detail,
            section: need.section,
            ticked,
            need,
        };
    }

    /** To buy, by store section in walking order, free-form items among them. */
    protected readonly toBuy = computed(() => {
        const extras = this.extras().map((extra): Line => ({
            id: extra.id,
            name: extra.name,
            amount: '',
            detail: '',
            section: extra.section ?? null,
            ticked: this.ticks().has(extra.id),
            extra,
        }));
        const lines = [...this.list().groceries.map((l) => this.toLine(l)), ...extras];
        return bySection(lines.sort((a, b) => a.name.localeCompare(b.name)));
    });
    /** Staples not on hand: check before buying. */
    protected readonly staples = computed(() => this.list().pantry.map((l) => this.toLine(l)));
    /** Already in the house. */
    protected readonly have = computed(() => this.list().stored);
    protected readonly notListed = computed(() =>
        this.list()
            .notListed.map((l) => l.name)
            .join(', '),
    );

    private readonly lines = computed(() => [
        ...this.toBuy().flatMap((g) => g.lines),
        ...this.staples(),
    ]);
    protected readonly total = computed(() => this.lines().length);
    protected readonly ticked = computed(() => this.lines().filter((l) => l.ticked));

    /** Thaw days and freshness problems, so they are seen while shopping. */
    protected readonly notices = computed(() => {
        const days = cycleDays(this.cycle(), this.store.settings(), this.store.days());
        const warnings = cycleWarnings({
            meals: this.meals(),
            days,
            recipesById: this.store.recipesById(),
            registry: this.store.registry(),
        });
        const thaw = Object.entries(warnings.thaw)
            .sort(([a], [b]) => a.localeCompare(b))
            .flatMap(([date, notes]) => notes.map((n) => `❄ ${formatDay(date)}: ${n}`));
        return [
            ...thaw,
            ...Object.values(warnings.byMeal).flatMap((notes) => notes.map((n) => `⚠ ${n}`)),
        ];
    });

    protected move(cycles: number): void {
        this.planning.open(addDays(this.cycle(), cycles * CYCLE_DAYS));
    }

    protected toggle(line: Line): void {
        const key = `${this.cycle()}#${line.id}`;
        const tick: Tick = { cycle: this.cycle(), line: line.id, amount: line.amount };
        void this.store.change(line.ticked ? remove('tick', key) : put('tick', key, tick));
    }

    protected uncheckAll(): void {
        const { undo } = this.store.undoable(
            ...this.ticked().map((l) => remove('tick', `${this.cycle()}#${l.id}`)),
        );
        this.toasts.show('Unchecked', { undo });
    }

    protected addExtra(name: HTMLInputElement, section: HTMLSelectElement): void {
        if (!name.value.trim()) return;
        const extra: GroceryExtra = {
            id: crypto.randomUUID(),
            cycle: this.cycle(),
            name: name.value.trim(),
            ...(section.value ? { section: section.value } : {}),
        };
        void this.store.change(put('extra', `${extra.cycle}#${extra.id}`, extra));
        name.value = '';
        name.focus();
    }

    protected removeExtra(line: Line): void {
        const { undo } = this.store.undoable(
            remove('extra', `${this.cycle()}#${line.id}`),
            remove('tick', `${this.cycle()}#${line.id}`),
        );
        this.toasts.show(`Removed ${line.name}`, { undo });
    }

    protected async copy(): Promise<void> {
        const left = (group: { label: string; lines: Line[] }) => {
            const lines = group.lines
                .filter((l) => !l.ticked)
                .map((l) => `- ${l.name}${l.amount ? `: ${l.amount}` : ''}`);
            return lines.length ? [[group.label, ...lines].join('\n')] : [];
        };
        const text = [
            ...this.toBuy(),
            { label: 'Staples (check before buying)', lines: this.staples() },
        ]
            .flatMap(left)
            .join('\n\n');
        try {
            await navigator.clipboard.writeText(text);
            this.toasts.show('Copied');
        } catch {
            this.toasts.error('Couldn’t copy');
        }
    }

    /**
     * Put what was bought into stock: the bought amount of every ticked line. Ticked lines
     * then leave the list because stock covers them; unticked lines stay. Free-form items
     * that were ticked are done with.
     */
    protected doneShopping(): void {
        const ticked = this.ticked();
        const needs = ticked.flatMap((l) => (l.need ? [l.need.need] : []));
        const date = this.planning.now();
        const stockChanges = shoppingChanges(
            needs,
            new Set(needs.map((n) => n.id)),
            this.store.stock(),
            date,
            () => crypto.randomUUID(),
        );
        const additions = stockChanges.map(stockEdit);
        const clearings = [
            ...ticked.map((l) => remove('tick', `${this.cycle()}#${l.id}`)),
            ...ticked.filter((l) => l.extra).map((l) => remove('extra', `${this.cycle()}#${l.id}`)),
        ];
        const undo = this.saveShopping(additions, clearings);
        this.toasts.show('Added to On hand', {
            undo,
            link: { label: 'On hand', to: '/food/storage' },
        });
    }

    /**
     * Save a finished shop, in one save when it fits. A very long list takes two: what was bought first, so that if the
     * second one fails the lines are still ticked and nothing bought is lost.
     *
     * @returns The Undo for all of it.
     */
    private saveShopping(additions: Change[], clearings: Change[]): () => void {
        const isOneSave = additions.length + clearings.length <= MAX_ROWS_PER_SAVE;
        const saves = isOneSave ? [[...additions, ...clearings]] : [additions, clearings];
        const undos = saves.map((changes) => this.store.undoable(...changes).undo);
        return () => undos.forEach((undo) => undo());
    }
}
