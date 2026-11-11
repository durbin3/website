import { TestBed } from '@angular/core/testing';
import { Meal, StockItem, StoredItem } from '../lib/model';
import { Toasts } from '../toasts/toasts';
import { ConflictError, FOOD_BACKEND, FoodBackend, WriteOp } from './backend';
import { FoodStore, edit, put, remove } from './store';

/** Storage in memory with the table's version check, shared by two stores to play two people. */
class SharedTable implements FoodBackend {
    readonly items = new Map<string, StoredItem>();
    writes = 0;
    failNext = false;

    async loadAll(): Promise<StoredItem[]> {
        return structuredClone([...this.items.values()]);
    }

    async write(ops: WriteOp[]): Promise<void> {
        if (this.failNext) {
            this.failNext = false;
            throw new Error('Network down');
        }
        if (ops.some((op) => (this.items.get(op.sk)?.v ?? null) !== op.expect))
            throw new ConflictError();
        this.writes++;
        for (const op of ops) {
            if (op.data == null) this.items.delete(op.sk);
            else
                this.items.set(op.sk, {
                    sk: op.sk,
                    v: (op.expect ?? 0) + 1,
                    data: structuredClone(op.data),
                });
        }
    }
}

describe('FoodStore', () => {
    let table: SharedTable;
    const open = async () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({ providers: [{ provide: FOOD_BACKEND, useValue: table }] });
        const store = TestBed.inject(FoodStore);
        await store.load();
        return { store, toasts: TestBed.inject(Toasts) };
    };
    const stock = (id: string, qty: string): StockItem => ({
        id,
        ingredientId: 'egg',
        qty,
        unit: '',
    });
    const meal = (id: string, extra: Partial<Meal> = {}): Meal => ({
        id,
        recipeId: 'soup',
        cycle: '2026-10-26',
        date: null,
        scale: 1,
        ...extra,
    });

    beforeEach(() => (table = new SharedTable()));

    it('a change shows at once and is saved with version 1, then 2', async () => {
        const { store } = await open();
        const saved = store.change(put('stock', 'a', stock('a', '12')));
        expect(store.stock()).toEqual([stock('a', '12')]);
        expect(store.saving()).toBe(true);
        expect(await saved).toBe(true);
        expect(store.saving()).toBe(false);
        expect(table.items.get('stock#a')?.v).toBe(1);

        await store.change(edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: '10' })));
        expect(table.items.get('stock#a')).toEqual({ sk: 'stock#a', v: 2, data: stock('a', '10') });
    });

    it('two people editing the same item cannot lose each other’s change', async () => {
        const eric = await open();
        await eric.store.change(put('meal', 'm', meal('m')));
        const sarah = await open();

        // Both have version 1. Eric sets the day; Sarah, not having seen that, adds a side.
        await eric.store.change(edit<Meal>('meal', 'm', (m) => ({ ...m!, date: '2026-10-27' })));
        const saved = await sarah.store.change(
            edit<Meal>('meal', 'm', (m) => ({ ...m!, sides: [{ recipeId: 'rice', scale: 1 }] })),
        );

        expect(saved).toBe(true);
        const both = meal('m', { date: '2026-10-27', sides: [{ recipeId: 'rice', scale: 1 }] });
        expect(table.items.get('meal#m')).toEqual({ sk: 'meal#m', v: 3, data: both });
        expect(sarah.store.meals()).toEqual([both]);
    });

    it('quick successive edits are saved in order, each built on the one before', async () => {
        const { store } = await open();
        void store.change(put('stock', 'a', stock('a', '1')));
        void store.change(
            edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: String(Number(s!.qty) + 1) })),
        );
        const last = store.change(
            edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: String(Number(s!.qty) + 1) })),
        );
        expect(store.stock()[0].qty).toBe('3');
        await last;
        expect(table.items.get('stock#a')).toEqual({ sk: 'stock#a', v: 3, data: stock('a', '3') });
    });

    it('items changed together are saved together or not at all', async () => {
        const eric = await open();
        await eric.store.change(
            put('stock', 'a', stock('a', '1')),
            put('stock', 'b', stock('b', '1')),
        );
        expect(table.writes).toBe(1);

        // Sarah deletes both, but only if `a` is still at 1. Eric changes `a` first.
        const sarah = await open();
        await eric.store.change(edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: '5' })));
        const saved = await sarah.store.change(
            edit<StockItem>('stock', 'a', (s) => {
                if (s?.qty !== '1') throw new Error('No longer 1');
                return undefined;
            }),
            remove('stock', 'b'),
        );
        expect(saved).toBe(false);
        expect([...table.items.keys()].sort()).toEqual(['stock#a', 'stock#b']);
        // The screen goes back to what is really stored.
        expect(
            sarah.store
                .stock()
                .map((s) => s.qty)
                .sort(),
        ).toEqual(['1', '5']);
    });

    it('a failed save is taken back off the screen and reported', async () => {
        const { store, toasts } = await open();
        table.failNext = true;
        const saved = store.change(put('stock', 'a', stock('a', '12')));
        expect(store.stock().length).toBe(1);
        expect(await saved).toBe(false);
        expect(store.stock()).toEqual([]);
        expect(toasts.shown().map((t) => [t.text, t.error])).toEqual([['Network down', true]]);
    });

    it('undo puts the items back as they were', async () => {
        const { store } = await open();
        await store.change(put('stock', 'a', stock('a', '12')));
        const { saved, undo } = store.undoable(
            remove('stock', 'a'),
            put('stock', 'b', stock('b', '1')),
        );
        await saved;
        expect(store.stock()).toEqual([stock('b', '1')]);
        undo();
        expect(store.stock()).toEqual([stock('a', '12')]);
        await store.change();
        expect([...table.items.keys()]).toEqual(['stock#a']);
    });

    it('undo refuses when the other person has edited the item since', async () => {
        const eric = await open();
        await eric.store.change(put('stock', 'a', stock('a', '12')));
        const { saved, undo } = eric.store.undoable(
            edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: '6' })),
        );
        await saved;

        const sarah = await open();
        await sarah.store.change(edit<StockItem>('stock', 'a', (s) => ({ ...s!, qty: '5' })));

        TestBed.resetTestingModule();
        undo();
        await eric.store.change();
        expect(table.items.get('stock#a')?.data).toEqual(stock('a', '5'));
        expect(eric.store.stock()).toEqual([stock('a', '5')]);
        expect(eric.toasts.shown().at(-1)?.error).toBe(true);
    });

    it('settings fall back to defaults until they are saved', async () => {
        const { store } = await open();
        expect(store.settings().people).toEqual(['Eric', 'Sarah']);
        await store.change(put('settings', '', { cycleStart: '2026-11-02' }));
        expect(store.settings().cycleStart).toBe('2026-11-02');
        expect(store.settings().dayEffort.sat).toBe(4);
    });
});
