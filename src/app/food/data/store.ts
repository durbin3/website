/**
 * The dashboard's data in memory: what the screens read, and the one way to change it.
 * Each screen says what it needs and the store loads only that (FOOD_DASHBOARD_PLAN.md, "What each screen loads").
 */
import {
    DestroyRef,
    Injectable,
    Signal,
    computed,
    effect,
    inject,
    signal,
    untracked,
} from '@angular/core';
import { cycleStart } from '../lib/dates';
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
    StockEntry,
    StockItem,
    StoredItem,
    Tick,
    sortKey,
} from '../lib/model';
import { normalizeSettings } from '../lib/settings';
import { Toasts } from '../toasts/toasts';
import { ConflictError, FOOD_BACKEND, WriteOp } from './backend';
import {
    Fields,
    RECIPE_AMOUNT_FIELDS,
    RECIPE_LIST_FIELDS,
    TableName,
    TableRows,
    fromRow,
    isSameValue,
    rowKeyOf,
    toMeal,
    toRecipe,
    withListFacts,
} from './tables';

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
 *
 * A recipe may be only partly loaded, so its `update` must cope with missing fields.
 * Fields it leaves alone are never written, so the parts that aren't loaded are safe.
 */
export const edit = <T>(
    kind: ItemKind,
    id: string,
    update: (current: T | undefined) => T | undefined,
): Change => ({
    sk: sortKey(kind, id),
    update: update as Change['update'],
});

/** Change what is on hand of one ingredient. */
export const editStock = (
    ingredientId: string,
    update: (entries: StockEntry[]) => StockEntry[],
): Change =>
    edit<IngredientInfo>('ingredient', ingredientId, (info) => {
        // A recipe can use an ingredient nobody has registered; buying it registers it.
        const known = info ?? { name: ingredientId.replace(/-/g, ' ') };
        return { ...known, stock: update(known.stock ?? []) };
    });

/** Undo was asked for, but one of the items has been edited since. */
export class UndoRefused extends Error {
    constructor() {
        super('Changed since, so it can’t be undone');
        this.name = 'UndoRefused';
    }
}

/**
 * Something a screen needs loaded:
 *   - recipes: every recipe as the list shows it.
 *   - amounts: every recipe with its ingredient amounts, but not its steps.
 *   - recipe:<id>: one whole recipe.
 *   - trip:<cycle>: one shopping trip's ticks and hand-typed items.
 *   - ingredients, meals, settings: that whole table.
 */
export type Need =
    | 'settings'
    | 'ingredients'
    | 'meals'
    | 'recipes'
    | 'amounts'
    | `recipe:${string}`
    | `trip:${string}`;

/** How much of a recipe is loaded, least first. */
const LIST = 0;
const AMOUNTS = 1;
const WHOLE = 2;

/** What came back for one need. */
interface Loaded {
    items: StoredItem[];
    /** How much of each recipe came with it. */
    detail: number;
    /** Whether an item is one this load would have returned, so that its absence means it was deleted. */
    covers: (sk: string) => boolean;
}

const MAX_ATTEMPTS = 4;

/** What a change makes of an item. */
function applyChange(change: Change, current: unknown): unknown {
    const next = change.update(current);
    const isChangedRecipe = change.sk.startsWith('recipe#') && next && next !== current;
    return isChangedRecipe ? withListFacts(next as Fields) : next;
}

/**
 * Put back only the fields that a change made different, and only if nobody has changed those since.
 * Editing an ingredient's aisle then doesn't block undoing a change to what is on hand.
 *
 * @throws UndoRefused when one of those fields has been edited since.
 */
function undoFields(before: unknown, after: unknown, current: unknown): unknown {
    const refuseUnless = (isUnchanged: boolean): void => {
        if (!isUnchanged) throw new UndoRefused();
    };
    if (before === undefined) {
        refuseUnless(isSameValue(current, after));
        return undefined;
    }
    if (after === undefined) {
        refuseUnless(current === undefined);
        return before;
    }
    refuseUnless(current !== undefined);
    const restored = { ...(current as Fields) };
    const [was, became] = [before as Fields, after as Fields];
    for (const name of new Set([...Object.keys(was), ...Object.keys(became)])) {
        if (isSameValue(was[name], became[name])) continue;
        refuseUnless(isSameValue(restored[name], became[name]));
        restored[name] = was[name];
    }
    return restored;
}

/**
 * Everything the dashboard has loaded, kept in signals.
 *
 * Changes show at once and are saved in the background, one at a time and in order. Each
 * save says which version of each item it is based on. If the other person changed one
 * first, the save is refused; the store reloads those items and reapplies the change.
 * Items changed together (cooking a meal, deleting a recipe) are saved together or not at all.
 */
@Injectable({ providedIn: 'root' })
export class FoodStore {
    private readonly backend = inject(FOOD_BACKEND);
    private readonly toasts = inject(Toasts);

    /** What storage holds, as last confirmed. */
    private readonly confirmed = new Map<string, StoredItem>();
    /** How much of each recipe in `confirmed` is loaded. */
    private readonly recipeDetail = new Map<string, number>();
    /** Changes shown but not yet saved, oldest first. */
    private readonly queue: { changes: Change[]; done: (saved: boolean) => void }[] = [];
    private draining = false;

    /** What each open screen needs. */
    private readonly openScreens = new Set<() => Need[]>();
    private readonly loadedNeeds = signal<ReadonlySet<Need>>(new Set());
    private readonly inFlight = new Map<Need, Promise<void>>();
    /** For each load under way, the items saved since it began: what it brings back for those is out of date. */
    private readonly savedDuringLoads = new Set<Set<string>>();

    /** Item contents by sort key: the confirmed items with every queued change applied. */
    private readonly items = signal<ReadonlyMap<string, unknown>>(new Map());

    /** True while any change is waiting to be saved. */
    readonly saving = signal(false);

    private readonly storedRecipes = this.byId<Fields>('recipe');
    /** Every loaded recipe. Fields that aren't loaded are empty; see `need`. */
    readonly recipesById = computed((): Record<string, Recipe> =>
        Object.fromEntries(
            Object.entries(this.storedRecipes()).map(([id, fields]) => [id, toRecipe(fields)]),
        ),
    );
    readonly recipes = computed(() =>
        Object.values(this.recipesById()).sort((a, b) => a.name.localeCompare(b.name)),
    );

    private readonly ingredients = this.byId<IngredientInfo>('ingredient');
    readonly registry: Signal<Registry> = computed(() => ({ ingredients: this.ingredients() }));
    /** What is in the house, from every ingredient. */
    readonly stock = computed((): StockItem[] =>
        Object.entries(this.ingredients()).flatMap(([ingredientId, info]) =>
            (info.stock ?? []).map((entry) => ({ ...entry, ingredientId })),
        ),
    );

    readonly settings: Signal<Settings> = computed(() =>
        normalizeSettings(this.items().get('settings') as Partial<Settings>),
    );
    private readonly storedMeals = this.list<Fields>('meal');
    private readonly allMeals = computed((): Meal[] => {
        const anchor = this.settings().cycleStart;
        return this.storedMeals().map((fields) => {
            const meal = toMeal(fields);
            // A dated meal belongs to the cycle its date is in, whatever cycle it was picked for.
            return meal.date ? { ...meal, cycle: cycleStart(anchor, meal.date) } : meal;
        });
    });
    /** The meals on the plan, cooked ones included. */
    readonly meals = computed(() => this.allMeals().filter((meal) => !meal.isUnplanned));
    /** Everything that was actually made, planned or not. */
    readonly cooked = computed((): Cooked[] =>
        this.allMeals().flatMap(({ id, recipeId, cookedOn, scale, sides, ratings, ratingNote }) =>
            recipeId && cookedOn
                ? [{ id, recipeId, date: cookedOn, scale, sides, ratings, ratingNote }]
                : [],
        ),
    );

    readonly days = this.byId<DayOverride>('day');
    readonly suggestions = this.byId<Recommendation>('suggestion');
    readonly extras = this.list<GroceryExtra>('extra');
    private readonly storedTicks = this.list<Tick>('tick');
    // A line with no amount is stored without one.
    readonly ticks = computed(() =>
        this.storedTicks().map((tick) => ({ ...tick, amount: tick.amount ?? '' })),
    );

    constructor() {
        // Pick up the other person's changes when coming back to the tab. No polling timer.
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void this.refresh();
        });
    }

    // --- Loading -----------------------------------------------------------------------------

    /**
     * Say what a screen needs. Call it while the screen is being created; the screen counts as open until it is
     * destroyed. What is already loaded is reused.
     *
     * @param needs What the screen needs. It may read signals, so a need can depend on what has loaded already.
     * @returns True once everything it needs is loaded.
     */
    need(needs: () => Need[]): Signal<boolean> {
        this.openScreens.add(needs);
        inject(DestroyRef).onDestroy(() => this.openScreens.delete(needs));
        effect(() => {
            const missing = needs().filter((need) => !this.has(need));
            untracked(() => void this.load(missing));
        });
        return computed(() => needs().every((need) => this.has(need)));
    }

    /** Whether something is loaded. */
    has(need: Need): boolean {
        const loaded = this.loadedNeeds();
        return loaded.has(need) || (need === 'recipes' && loaded.has('amounts'));
    }

    /** Load again what the open screens use. The rest is loaded when a screen next needs it. */
    async refresh(): Promise<void> {
        const inUse = new Set([...this.openScreens].flatMap((needs) => untracked(needs)));
        this.loadedNeeds.update((loaded) => new Set([...loaded].filter((need) => inUse.has(need))));
        await this.load([...inUse]);
    }

    /** Load these, or join a load of them that is already under way. Failures are shown, not thrown. */
    async load(needs: Need[]): Promise<void> {
        const fresh = [...new Set(needs)].filter((need) => !this.inFlight.has(need));
        if (fresh.length) {
            const loading = this.fetch(fresh)
                .catch((error) =>
                    this.toasts.error(
                        error instanceof Error && error.message ? error.message : 'Couldn’t load',
                    ),
                )
                .finally(() => fresh.forEach((need) => this.inFlight.delete(need)));
            fresh.forEach((need) => this.inFlight.set(need, loading));
        }
        await Promise.all(needs.map((need) => this.inFlight.get(need)));
    }

    /** Fetch these together and show them together, so a screen never sees half of what it asked for. */
    private async fetch(needs: Need[]): Promise<void> {
        const savedSince = new Set<string>();
        this.savedDuringLoads.add(savedSince);
        try {
            const results = await Promise.all(needs.map((need) => this.fetchNeed(need)));
            for (const result of results) this.accept(result, savedSince);
            this.show();
            const promised = [...untracked(this.loadedNeeds), ...needs];
            this.loadedNeeds.set(new Set(promised.filter((need) => this.isStillMet(need))));
        } finally {
            this.savedDuringLoads.delete(savedSince);
        }
    }

    private async fetchNeed(need: Need): Promise<Loaded> {
        const [name, ...idParts] = need.split(':');
        const id = idParts.join(':');
        const isIn = (table: TableName) => (sk: string) => rowKeyOf(sk).table === table;
        switch (name) {
            case 'recipes':
                return {
                    items: await this.backend.loadTable('recipes', RECIPE_LIST_FIELDS),
                    detail: LIST,
                    covers: isIn('recipes'),
                };
            case 'amounts':
                return {
                    items: await this.backend.loadTable('recipes', RECIPE_AMOUNT_FIELDS),
                    detail: AMOUNTS,
                    covers: isIn('recipes'),
                };
            case 'recipe': {
                const recipe = await this.backend.loadItem(sortKey('recipe', id));
                return {
                    items: recipe ? [recipe] : [],
                    detail: WHOLE,
                    covers: (sk) => sk === sortKey('recipe', id),
                };
            }
            case 'trip':
                return {
                    items: await this.backend.loadTrip(id),
                    detail: WHOLE,
                    covers: (sk) => isIn('grocery')(sk) && sk.split('#')[1] === id,
                };
            default: {
                const table = name as TableName;
                return {
                    items: await this.backend.loadTable(table),
                    detail: WHOLE,
                    covers: isIn(table),
                };
            }
        }
    }

    /** Take in what a load brought back. */
    private accept({ items, detail, covers }: Loaded, savedSince: ReadonlySet<string>): void {
        const present = new Set(items.map((item) => item.sk));
        for (const sk of [...this.confirmed.keys()])
            if (covers(sk) && !present.has(sk) && !savedSince.has(sk)) this.confirmed.delete(sk);

        for (const item of items) {
            const held = this.confirmed.get(item.sk);
            // Our own save finished after this load began, so what we hold is newer.
            if (savedSince.has(item.sk) || (held && held.v > item.v)) continue;
            if (!item.sk.startsWith('recipe#')) {
                this.confirmed.set(item.sk, item);
                continue;
            }
            this.acceptRecipe(item, detail, held);
        }
    }

    /**
     * Take in a recipe that may be only partly loaded.
     *
     * The same version adds to the fields already held. A new version replaces them, because the held steps or
     * amounts may be out of date; whatever needed those then loads them again.
     */
    private acceptRecipe(item: StoredItem, detail: number, held: StoredItem | undefined): void {
        const heldDetail = this.recipeDetail.get(item.sk) ?? LIST;
        if (held?.v === item.v) {
            const data = { ...(held.data as Fields), ...(item.data as Fields) };
            this.confirmed.set(item.sk, { ...item, data });
            this.recipeDetail.set(item.sk, Math.max(heldDetail, detail));
            return;
        }
        this.confirmed.set(item.sk, item);
        this.recipeDetail.set(item.sk, detail);
    }

    /** Whether the recipes held still have everything this need promised; a newer version may have come without it. */
    private isStillMet(need: Need): boolean {
        const recipeSks = [...this.confirmed.keys()].filter((sk) => sk.startsWith('recipe#'));
        const detailOf = (sk: string): number => this.recipeDetail.get(sk) ?? LIST;
        if (need === 'amounts') return recipeSks.every((sk) => detailOf(sk) >= AMOUNTS);
        if (!need.startsWith('recipe:')) return true;
        const sk = sortKey('recipe', need.slice('recipe:'.length));
        return !this.confirmed.has(sk) || detailOf(sk) === WHOLE;
    }

    /**
     * Fill an empty database from a converted data file. Items that already exist are left alone, so a load that was
     * interrupted can be run again.
     *
     * @throws When a row can't be saved.
     */
    async importRows(rowsByTable: TableRows): Promise<void> {
        // Recipes go last: the button for this shows until there are recipes, so it stays if this stops partway.
        const order: TableName[] = ['settings', 'ingredients', 'meals', 'grocery', 'recipes'];
        for (const table of order) {
            for (const row of rowsByTable[table] ?? []) {
                const { sk, data } = fromRow(table, row);
                try {
                    await this.backend.write([{ sk, expect: null, set: data }]);
                } catch (error) {
                    if (!(error instanceof ConflictError)) throw error;
                }
            }
        }
        await this.refresh();
    }

    // --- Changing ----------------------------------------------------------------------------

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
     * Like `change`, and also returns the Undo for it. Undo puts back the fields that
     * changed, and refuses if any of those has been edited since.
     */
    undoable(...changes: Change[]): { saved: Promise<boolean>; undo: () => void } {
        const before = this.items();
        const saved = this.change(...changes);
        const after = this.items();
        const sks = [...new Set(changes.map((c) => c.sk))];
        const undo = (): void =>
            void this.change(
                ...sks.map((sk) => ({
                    sk,
                    update: (current: unknown) =>
                        undoFields(before.get(sk), after.get(sk), current),
                })),
            );
        return { saved, undo };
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
            const next = this.contentsAfter(changes);
            const ops = this.opsFor(next);
            if (!ops.length) return;
            try {
                await this.backend.write(ops);
            } catch (e) {
                if (!(e instanceof ConflictError) || attempt === MAX_ATTEMPTS) throw e;
                // The other person saved first: take their version and reapply ours to it.
                await this.reloadItems(ops.map((op) => op.sk));
                continue;
            }
            for (const op of ops) this.confirm(op, next.get(op.sk));
            return;
        }
    }

    /** Record a write that went through. */
    private confirm(op: WriteOp, data: unknown): void {
        for (const savedSince of this.savedDuringLoads) savedSince.add(op.sk);
        if (!op.set) {
            this.confirmed.delete(op.sk);
            return;
        }
        this.confirmed.set(op.sk, { sk: op.sk, v: (op.expect ?? 0) + 1, data });
        // A recipe that has just been created is all there.
        if (op.expect == null) this.recipeDetail.set(op.sk, WHOLE);
    }

    private async reloadItems(sks: string[]): Promise<void> {
        const latest = await Promise.all(sks.map((sk) => this.backend.loadItem(sk)));
        latest.forEach((item, index) => {
            if (!item) {
                this.confirmed.delete(sks[index]);
                return;
            }
            this.confirmed.set(item.sk, item);
            this.recipeDetail.set(item.sk, WHOLE);
        });
        this.show();
    }

    /** What each changed item becomes. Several changes to one item build on each other. */
    private contentsAfter(changes: Change[]): Map<string, unknown> {
        const next = new Map<string, unknown>();
        for (const change of changes) {
            const current = next.has(change.sk)
                ? next.get(change.sk)
                : this.confirmed.get(change.sk)?.data;
            next.set(change.sk, applyChange(change, current));
        }
        return next;
    }

    /** The writes that take the confirmed items to `next`. Unchanged items and fields are left out. */
    private opsFor(next: Map<string, unknown>): WriteOp[] {
        return [...next].flatMap(([sk, data]): WriteOp[] => {
            const held = this.confirmed.get(sk);
            if (data == null) return held ? [{ sk, expect: held.v, set: null }] : [];
            if (!held) return [{ sk, expect: null, set: data as Fields }];
            const [was, becomes] = [held.data as Fields, data as Fields];
            const changed = Object.entries(becomes).filter(
                ([name, value]) => !isSameValue(value, was[name]),
            );
            const removed = Object.keys(was).filter(
                (name) => becomes[name] === undefined && !isSameValue(was[name], undefined),
            );
            const set = Object.fromEntries(changed.filter(([, value]) => value !== undefined));
            if (!Object.keys(set).length && !removed.length) return [];
            return [{ sk, expect: held.v, set, remove: removed }];
        });
    }

    /** Recompute what the screens see: confirmed items, then every queued change in order. */
    private show(): void {
        const view = new Map<string, unknown>(
            [...this.confirmed].map(([sk, item]) => [sk, item.data]),
        );
        for (const job of this.queue) {
            const draft = new Map(view);
            try {
                for (const change of job.changes) {
                    const data = applyChange(change, draft.get(change.sk));
                    if (data === undefined) draft.delete(change.sk);
                    else draft.set(change.sk, data);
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
