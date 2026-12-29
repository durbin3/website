import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Planning } from '../data/planning';
import { FoodStore, editStock } from '../data/store';
import { daysBetween } from '../lib/dates';
import { matchIngredient } from '../lib/match';
import { StockEntry, StockItem, StockLocation } from '../lib/model';
import { parseQuantity } from '../lib/quantity';
import { Toasts } from '../toasts/toasts';

const PLACES: { key: string; location: StockLocation; label: string }[] = [
    { key: 'fridge', location: 'fridge', label: 'Fridge' },
    { key: 'freezer', location: 'freezer', label: 'Freezer' },
    { key: 'pantry', location: 'pantry', label: 'Pantry' },
    { key: 'other', location: '', label: 'Other' },
];

interface Row {
    item: StockItem;
    name: string;
    staple: boolean;
    /** How long it keeps, as text. */
    keeps: string;
    /** Past its shelf life. */
    stale: boolean;
    /** The amount isn't a number, so it counts as none. */
    unread: boolean;
}

/** What is in the house now, by where it is kept. */
@Component({
    selector: 'food-storage',
    imports: [RouterLink, NgTemplateOutlet],
    templateUrl: './storage.html',
    styleUrl: './storage.scss',
})
export class Storage {
    protected readonly store = inject(FoodStore);
    private readonly planning = inject(Planning);
    private readonly toasts = inject(Toasts);

    /** From the route: /food/storage/:tab */
    readonly tab = input<string>();

    protected readonly loaded = this.store.need(() => ['ingredients']);
    protected readonly places = PLACES;
    protected readonly place = computed(
        () => PLACES.find((p) => p.key === this.tab()) ?? PLACES[0],
    );
    protected readonly counts = computed(() => {
        const stock = this.store.stock();
        return Object.fromEntries(
            PLACES.map((p) => [
                p.key,
                stock.filter((s) => (s.location ?? '') === p.location).length,
            ]),
        );
    });
    protected readonly names = computed(() =>
        Object.values(this.store.registry().ingredients)
            .map((i) => i.name)
            .sort((a, b) => a.localeCompare(b)),
    );

    private readonly rows = computed(() => {
        const registry = this.store.registry();
        const now = this.planning.now();
        return this.store
            .stock()
            .filter((s) => (s.location ?? '') === this.place().location)
            .map((item): Row => {
                const info = registry.ingredients[item.ingredientId];
                const shelf = info?.shelfLifeDays;
                let keeps = '—';
                let stale = false;
                if (shelf && item.location === 'freezer') keeps = 'frozen';
                else if (shelf && !item.added) keeps = `${shelf} days`;
                else if (shelf && item.added) {
                    const left = shelf - daysBetween(item.added, now);
                    stale = left < 0;
                    keeps =
                        left < 0
                            ? `⚠ ${-left} days past`
                            : left === 0
                              ? 'use today'
                              : `${left} days left`;
                }
                const unread = !!item.qty?.trim() && parseQuantity(item.qty) == null;
                return {
                    item,
                    name: info?.name ?? item.ingredientId,
                    staple: !!info?.staple,
                    keeps,
                    stale,
                    unread,
                };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    });
    /** Counted items first, then the staples under their own heading. */
    protected readonly counted = computed(() => this.rows().filter((r) => !r.staple));
    protected readonly staples = computed(() => this.rows().filter((r) => r.staple));

    /** Add something from the registry. New ingredients come in through recipes, not here. */
    protected add(name: HTMLInputElement, qty: HTMLInputElement, unit: HTMLInputElement): void {
        const registry = this.store.registry();
        const id = matchIngredient(name.value, registry)?.id;
        if (!id)
            return this.toasts.error(
                name.value.trim()
                    ? `No ingredient called “${name.value.trim()}”`
                    : 'Pick an ingredient',
            );
        const staple = !!registry.ingredients[id].staple;
        // A staple is have-it-or-not, so it is listed once overall.
        if (staple && this.store.stock().some((s) => s.ingredientId === id))
            return this.toasts.error('Already on hand');
        const added: StockEntry = {
            id: crypto.randomUUID(),
            ...(staple ? {} : { qty: qty.value.trim(), unit: unit.value.trim() }),
            location: this.place().location,
            added: this.planning.now(),
        };
        void this.store.change(editStock(id, (entries) => [...entries, added]));
        name.value = qty.value = unit.value = '';
        name.focus();
    }

    protected set(item: StockItem, change: Partial<StockEntry>): void {
        void this.store.change(
            editStock(item.ingredientId, (entries) =>
                entries.map((entry) => (entry.id === item.id ? { ...entry, ...change } : entry)),
            ),
        );
    }

    protected removeItem(row: Row): void {
        const { undo } = this.store.undoable(
            editStock(row.item.ingredientId, (entries) =>
                entries.filter((entry) => entry.id !== row.item.id),
            ),
        );
        this.toasts.show(`Removed ${row.name}`, { undo });
    }
}
