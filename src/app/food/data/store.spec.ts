import { TestBed } from '@angular/core/testing';
import { IngredientInfo, Meal, Recipe, StockEntry } from '../lib/model';
import { meal, recipe, row } from '../lib/testing';
import { Toasts } from '../toasts/toasts';
import { FOOD_BACKEND, WriteOp } from './backend';
import { FoodStore, edit, editStock, put, remove } from './store';
import { TableRows } from './tables';
import { MemoryBackend, openStore } from './testing';

/** The in-memory tables, counting saves and failing one on request. */
class SharedTables extends MemoryBackend {
    readonly writes: WriteOp[][] = [];
    failNext = false;

    override async write(ops: WriteOp[]): Promise<void> {
        if (this.failNext) {
            this.failNext = false;
            throw new Error('Network down');
        }
        await super.write(ops);
        this.writes.push(ops);
    }
}

describe('FoodStore', () => {
    let tables: SharedTables;
    const open = async (): Promise<{ store: FoodStore; toasts: Toasts }> => {
        TestBed.resetTestingModule();
        const store = await openStore(tables);
        return { store, toasts: TestBed.inject(Toasts) };
    };
    const versionOf = (sk: string): unknown => tables.rows.get(sk)?.row['v'];
    const eggs = (qty: string): StockEntry => ({ id: 'carton', qty, unit: '' });
    const storedStock = () => tables.stored<IngredientInfo>('ingredient', 'egg')?.stock;

    beforeEach(() => {
        tables = new SharedTables();
        tables.seed('ingredient', 'egg', { name: 'egg', stock: [eggs('12')] });
    });

    it('a change shows at once and is saved as the next version', async () => {
        const { store } = await open();
        const saving = store.change(editStock('egg', () => [eggs('10')]));
        expect(store.stock()).toEqual([{ ...eggs('10'), ingredientId: 'egg' }]);
        expect(store.saving()).toBe(true);
        expect(await saving).toBe(true);
        expect(store.saving()).toBe(false);
        expect(versionOf('ingredient#egg')).toBe(2);
        expect(storedStock()).toEqual([eggs('10')]);
    });

    it('two people editing the same item cannot lose each other’s change', async () => {
        const eric = await open();
        await eric.store.change(put('meal', 'm', meal('m', 'soup')));
        const sarah = await open();

        // Both have version 1. Eric sets the day; Sarah, not having seen that, adds a side.
        await eric.store.change(edit<Meal>('meal', 'm', (m) => ({ ...m!, date: '2026-10-27' })));
        const saved = await sarah.store.change(
            edit<Meal>('meal', 'm', (m) => ({ ...m!, sides: [{ recipeId: 'rice', scale: 1 }] })),
        );

        expect(saved).toBe(true);
        const both = tables.stored<Meal>('meal', 'm')!;
        expect([both.date, both.sides]).toEqual(['2026-10-27', [{ recipeId: 'rice', scale: 1 }]]);
        expect(versionOf('meal#m')).toBe(3);
        expect(sarah.store.meals()[0].date).toBe('2026-10-27');
    });

    it('quick successive edits are saved in order, each built on the one before', async () => {
        const { store } = await open();
        const addOne = editStock('egg', ([entry]) => [
            { ...entry, qty: String(Number(entry.qty) + 1) },
        ]);
        void store.change(addOne);
        const last = store.change(addOne);
        expect(store.stock()[0].qty).toBe('14');
        await last;
        expect(storedStock()).toEqual([eggs('14')]);
    });

    it('items changed together are saved together or not at all', async () => {
        const eric = await open();
        await eric.store.change(put('meal', 'm', meal('m', 'soup')));
        const sarah = await open();
        await eric.store.change(editStock('egg', () => [eggs('5')]));

        // Sarah's change needs the eggs to still be at 12.
        const saved = await sarah.store.change(
            editStock('egg', ([entry]) => {
                if (entry.qty !== '12') throw new Error('No longer 12');
                return [];
            }),
            remove('meal', 'm'),
        );
        expect(saved).toBe(false);
        expect(tables.stored('meal', 'm')).toBeDefined();
        // The screen goes back to what is really stored.
        expect(sarah.store.stock()[0].qty).toBe('5');
        expect(sarah.store.meals().length).toBe(1);
    });

    it('a failed save is taken back off the screen and reported', async () => {
        const { store, toasts } = await open();
        tables.failNext = true;
        const saving = store.change(editStock('egg', () => []));
        expect(store.stock()).toEqual([]);
        expect(await saving).toBe(false);
        expect(store.stock().length).toBe(1);
        expect(toasts.shown().map((t) => [t.text, t.error])).toEqual([['Network down', true]]);
    });

    it('settings fall back to defaults until they are saved', async () => {
        const { store } = await open();
        expect(store.settings().people).toEqual(['Eric', 'Sarah']);
        await store.change(put('settings', '', { cycleStart: '2026-11-02' }));
        expect(store.settings().cycleStart).toBe('2026-11-02');
        expect(store.settings().dayEffort.sat).toBe(4);
    });

    describe('undo', () => {
        it('puts the items back as they were', async () => {
            const { store } = await open();
            const { saved, undo } = store.undoable(
                remove('ingredient', 'egg'),
                put('ingredient', 'rice', { name: 'rice' }),
            );
            await saved;
            expect(Object.keys(store.registry().ingredients)).toEqual(['rice']);
            undo();
            await store.change();
            expect(tables.stored<IngredientInfo>('ingredient', 'egg')).toEqual({
                name: 'egg',
                stock: [eggs('12')],
            });
            expect(tables.stored('ingredient', 'rice')).toBeUndefined();
        });

        it('refuses when the other person has changed the same thing since', async () => {
            const eric = await open();
            const { saved, undo } = eric.store.undoable(editStock('egg', () => [eggs('6')]));
            await saved;
            const sarah = await open();
            await sarah.store.change(editStock('egg', () => [eggs('5')]));

            undo();
            await eric.store.change();
            expect(storedStock()).toEqual([eggs('5')]);
            expect(eric.toasts.shown().at(-1)?.error).toBe(true);
        });

        it('leaves alone other parts of the item changed since', async () => {
            const { store } = await open();
            const { saved, undo } = store.undoable(editStock('egg', () => []));
            await saved;
            await store.change(
                edit<IngredientInfo>('ingredient', 'egg', (e) => ({ ...e!, section: 'dairy' })),
            );
            undo();
            await store.change();
            expect(tables.stored<IngredientInfo>('ingredient', 'egg')).toEqual({
                name: 'egg',
                section: 'dairy',
                stock: [eggs('12')],
            });
        });
    });

    describe('partly loaded recipes', () => {
        const steps = ['Beat.', 'Fry.'];

        /** A store that has loaded only what the recipe list shows. */
        const openList = async (): Promise<FoodStore> => {
            tables.seed(
                'recipe',
                'omelette',
                recipe('omelette', [row('egg', '3')], { steps, notes: 'Hot pan' }),
            );
            TestBed.resetTestingModule();
            TestBed.configureTestingModule({
                providers: [{ provide: FOOD_BACKEND, useValue: tables }],
            });
            const store = TestBed.inject(FoodStore);
            await store.load(['recipes']);
            return store;
        };

        it('the list loads without amounts or steps, but knows the ingredients', async () => {
            const store = await openList();
            const listed = store.recipesById()['omelette'];
            expect([listed.ingredients, listed.steps]).toEqual([[], []]);
            expect([listed.lineFacts?.uses, listed.stepCount]).toEqual([['egg'], 2]);
            expect(store.has('recipes')).toBe(true);
            expect(store.has('amounts')).toBe(false);
        });

        it('editing one writes only what changed, so its steps and amounts survive', async () => {
            const store = await openList();
            await store.change(
                edit<Recipe>('recipe', 'omelette', (r) => ({ ...r!, trueServings: 2 })),
            );
            expect(tables.writes.at(-1)).toEqual([
                { sk: 'recipe#omelette', expect: 1, set: { trueServings: 2 }, remove: [] },
            ]);
            const stored = tables.stored<Recipe>('recipe', 'omelette')!;
            expect([stored.steps, stored.ingredients.length, stored.trueServings]).toEqual([
                steps,
                1,
                2,
            ]);
        });

        it('opening one adds the rest to it', async () => {
            const store = await openList();
            await store.load(['recipe:omelette']);
            expect(store.recipesById()['omelette'].steps).toEqual(steps);
        });

        it('a newer version in the list means its steps must be loaded again', async () => {
            const store = await openList();
            await store.load(['recipe:omelette']);
            tables.seed('recipe', 'omelette', recipe('omelette', [], { steps: ['Order in.'] }));
            await store.load(['recipes']);
            expect(store.has('recipe:omelette')).toBe(false);
            await store.load(['recipe:omelette']);
            expect(store.recipesById()['omelette'].steps).toEqual(['Order in.']);
        });

        it('a recipe the other person deleted goes away', async () => {
            const store = await openList();
            tables.rows.delete('recipe#omelette');
            await store.load(['recipes']);
            expect(store.recipes()).toEqual([]);
        });
    });

    it('a load that was overtaken by our own save does not bring the old value back', async () => {
        const { store } = await open();
        const slow = tables.loadTable.bind(tables);
        spyOn(tables, 'loadTable').and.callFake(async (...args) => {
            const items = await slow(...args);
            await new Promise((done) => setTimeout(done, 20));
            return items;
        });
        const loading = store.load(['ingredients']);
        await store.change(editStock('egg', () => [eggs('1')]));
        await loading;
        expect(store.stock()[0].qty).toBe('1');
    });

    it('a dated meal’s cycle follows its date; one made without planning is history only', async () => {
        tables.seed('settings', '', { cycleStart: '2026-10-19' });
        tables.seed('meal', 'planned', meal('planned', 'soup', '2026-11-03', { cycle: 'old' }));
        tables.seed(
            'meal',
            'surprise',
            meal('surprise', 'soup', '2026-11-04', { cookedOn: '2026-11-04', isUnplanned: true }),
        );
        const { store } = await open();
        expect(store.meals().map((m) => [m.id, m.cycle])).toEqual([['planned', '2026-11-02']]);
        expect(store.cooked().map((c) => c.id)).toEqual(['surprise']);
    });

    it('a data file fills an empty database, and running it again changes nothing', async () => {
        const rows: TableRows = {
            ingredients: [{ id: 'rice', v: 1, name: 'rice' }],
            recipes: [{ id: 'pilaf', v: 1, name: 'Pilaf', steps: ['Simmer.'] }],
        };
        const { store } = await open();
        await store.importRows(rows);
        await store.importRows(rows);
        expect(tables.stored<Recipe>('recipe', 'pilaf')?.steps).toEqual(['Simmer.']);
        expect(versionOf('ingredient#rice')).toBe(1);
    });
});
