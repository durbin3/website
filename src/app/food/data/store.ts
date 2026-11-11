import { Injectable, Signal, computed, inject, signal } from '@angular/core';
import {
    Cooked,
    DayOverride,
    GroceryExtra,
    IngredientInfo,
    ItemKind,
    Meal,
    Recipe,
    Recommendation,
    Registry,
    Settings,
    Shop,
    StockItem,
    StoredItem,
    Tick,
    sortKey,
} from '../lib/model';
import { normalizeSettings } from '../lib/settings';
import { Toasts } from '../toasts/toasts';
import { ConflictError, FOOD_BACKEND, WriteOp } from './backend';

/** One item's change: given what is stored now, what it should become (undefined deletes it). */
export interface Change {
    sk: string;
    update: (current: unknown) => unknown;
}

/** Set an item's contents. */
export const put = (kind: ItemKind, id: string, data: unknown): Change => ({
    sk: sortKey(kind, id),
    update: () => data,
});
/** Delete an item. */
export const remove = (kind: ItemKind, id: string): Change => ({
    sk: sortKey(kind, id),
    update: () => undefined,
});
/**
 * Change an item from its latest contents. Use this, not `put`, when the new value depends
 * on the old one: if the other person saved first, the change is reapplied to their version.
 */
export const edit = <T>(
    kind: ItemKind,
    id: string,
    update: (current: T | undefined) => T | undefined,
): Change => ({
    sk: sortKey(kind, id),
    update: update as Change['update'],
});

/** Undo was asked for, but one of the items has been edited since. */
export class UndoRefused extends Error {
    constructor() {
        super('Changed since, so it can’t be undone');
        this.name = 'UndoRefused';
    }
}

const MAX_ATTEMPTS = 4;
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Everything the dashboard knows, loaded in one go and kept in signals.
 *
 * Changes show at once and are saved in the background, one at a time and in order. Each
 * save says which version of each item it is based on. If the other person changed one
 * first, the save is refused; the store reloads and reapplies the change to their version.
 * Several items changed together (a merge, a delete with its clean-up) are saved together
 * or not at all.
 */
@Injectable({ providedIn: 'root' })
export class FoodStore {
    private readonly backend = inject(FOOD_BACKEND);
    private readonly toasts = inject(Toasts);

    /** What storage holds, as last confirmed. */
    private confirmed = new Map<string, StoredItem>();
    /** Changes shown but not yet saved, oldest first. */
    private readonly queue: { changes: Change[]; done: (saved: boolean) => void }[] = [];
    private draining = false;
    private loading: Promise<void> | null = null;

    /** Item contents by sort key: the confirmed items with every queued change applied. */
    private readonly items = signal<ReadonlyMap<string, unknown>>(new Map());

    readonly loaded = signal(false);
    readonly loadError = signal('');
    /** True while any change is waiting to be saved. */
    readonly saving = signal(false);

    readonly recipesById = this.byId<Recipe>('recipe');
    readonly recipes = computed(() =>
        Object.values(this.recipesById()).sort((a, b) => a.name.localeCompare(b.name)),
    );
    readonly registry: Signal<Registry> = computed(() => ({ ingredients: this.ingredients() }));
    readonly meals = this.list<Meal>('meal');
    readonly cooked = this.list<Cooked>('cooked');
    readonly days = this.byId<DayOverride>('day');
    readonly suggestions = this.byId<Recommendation>('suggestion');
    readonly stock = this.list<StockItem>('stock');
    readonly extras = this.list<GroceryExtra>('extra');
    readonly ticks = this.list<Tick>('tick');
    readonly shops = this.list<Shop>('shop');
    readonly settings: Signal<Settings> = computed(() =>
        normalizeSettings(this.items().get('settings') as Partial<Settings>),
    );
    private readonly ingredients = this.byId<IngredientInfo>('ingredient');

    constructor() {
        // Pick up the other person's changes when coming back to the tab. No polling timer.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible' && this.loaded()) void this.load();
        });
    }

    /** Load (or reload) everything. Safe to call often: calls made while one is running share it. */
    load(): Promise<void> {
        this.loading ??= this.reload()
            .then(() => {
                this.loaded.set(true);
                this.loadError.set('');
            })
            .catch((e) => this.loadError.set(e instanceof Error ? e.message : 'Couldn’t load'))
            .finally(() => (this.loading = null));
        return this.loading;
    }

    /**
     * Apply changes now and save them in order. Resolves true once saved; false if the save
     * failed (a toast says why, and the changes are taken back off the screen).
     */
    change(...changes: Change[]): Promise<boolean> {
        return new Promise((done) => {
            this.queue.push({ changes, done });
            this.show();
            void this.drain();
        });
    }

    /**
     * Like `change`, and also returns the Undo for it. Undo puts each item back as it was,
     * and refuses if any of them has been edited since.
     */
    undoable(...changes: Change[]): { saved: Promise<boolean>; undo: () => void } {
        const before = this.items();
        const saved = this.change(...changes);
        const after = this.items();
        const sks = [...new Set(changes.map((c) => c.sk))];
        const undo = () =>
            void this.change(
                ...sks.map((sk) => ({
                    sk,
                    update: (current: unknown) => {
                        if (!same(current, after.get(sk))) throw new UndoRefused();
                        return before.get(sk);
                    },
                })),
            );
        return { saved, undo };
    }

    private async reload(): Promise<void> {
        const loaded = await this.backend.loadAll();
        this.confirmed = new Map(loaded.map((item) => [item.sk, item]));
        this.show();
    }

    private async drain(): Promise<void> {
        if (this.draining) return;
        this.draining = true;
        this.saving.set(true);
        while (this.queue.length) {
            const job = this.queue[0];
            let saved = true;
            try {
                await this.save(job.changes);
            } catch (e) {
                saved = false;
                this.toasts.error(e instanceof Error && e.message ? e.message : 'Couldn’t save');
            }
            this.queue.shift();
            this.show();
            job.done(saved);
        }
        this.draining = false;
        this.saving.set(false);
    }

    private async save(changes: Change[]): Promise<void> {
        for (let attempt = 1; ; attempt++) {
            const ops = this.opsFor(changes);
            if (!ops.length) return;
            try {
                await this.backend.write(ops);
            } catch (e) {
                if (!(e instanceof ConflictError) || attempt === MAX_ATTEMPTS) throw e;
                // The other person saved first: take their version and reapply ours to it.
                await this.reload();
                continue;
            }
            for (const op of ops) {
                if (op.data == null) this.confirmed.delete(op.sk);
                else
                    this.confirmed.set(op.sk, {
                        sk: op.sk,
                        v: (op.expect ?? 0) + 1,
                        data: op.data,
                    });
            }
            return;
        }
    }

    /** The writes that take the confirmed items through `changes`. Unchanged items are left out. */
    private opsFor(changes: Change[]): WriteOp[] {
        const next = new Map<string, unknown>();
        for (const c of changes)
            next.set(
                c.sk,
                c.update(next.has(c.sk) ? next.get(c.sk) : this.confirmed.get(c.sk)?.data),
            );
        return [...next]
            .filter(([sk, data]) => !same(data, this.confirmed.get(sk)?.data))
            .map(([sk, data]) => ({
                sk,
                data: data ?? null,
                expect: this.confirmed.get(sk)?.v ?? null,
            }));
    }

    /** Recompute what the screens see: confirmed items, then every queued change in order. */
    private show(): void {
        const view = new Map<string, unknown>(
            [...this.confirmed].map(([sk, item]) => [sk, item.data]),
        );
        for (const job of this.queue) {
            const draft = new Map(view);
            try {
                for (const c of job.changes) {
                    const data = c.update(draft.get(c.sk));
                    if (data === undefined) draft.delete(c.sk);
                    else draft.set(c.sk, data);
                }
            } catch {
                // A change that can't apply (an Undo that is refused) shows nothing; saving reports it.
                continue;
            }
            draft.forEach((data, sk) => view.set(sk, data));
            for (const sk of view.keys()) if (!draft.has(sk)) view.delete(sk);
        }
        this.items.set(view);
    }

    /** Every item of one kind, keyed by the id after "<kind>#". Keeps its identity while unchanged. */
    private byId<T>(kind: ItemKind): Signal<Record<string, T>> {
        const prefix = `${kind}#`;
        return computed(
            () => {
                const out: Record<string, T> = {};
                for (const [sk, data] of this.items())
                    if (sk.startsWith(prefix)) out[sk.slice(prefix.length)] = data as T;
                return out;
            },
            {
                equal: (a, b) => {
                    const keys = Object.keys(a);
                    return (
                        keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
                    );
                },
            },
        );
    }

    private list<T>(kind: ItemKind): Signal<T[]> {
        const byId = this.byId<T>(kind);
        return computed(() => Object.values(byId()));
    }
}
