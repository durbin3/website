import { buildGroceryList } from './grocery';
import { Registry } from './model';
import { Need, computeNeeds } from './needs';
import { byId, meal, recipe, row } from './testing';

describe('needs', () => {
    const registry: Registry = {
        ingredients: {
            'chicken-breast': {
                name: 'chicken breast',
                purchase: { qty: '2', unit: 'lb' },
                conversions: [{ qty: '1', unit: '', equals: '1/2', toUnit: 'lb' }],
            },
            egg: { name: 'egg' },
            milk: { name: 'milk', staple: true },
            rice: { name: 'rice' },
        },
    };
    const recipes = byId([
        recipe('a', [row('chicken-breast', '3'), row('egg', '2'), row('rice', '1', 'cup')]),
        recipe('b', [row('chicken-breast', '1', 'lb'), row('egg', '1')]),
    ]);
    const meals = [meal('m1', 'a'), meal('m2', 'b')];
    const keyed = (needs: Need[]) => Object.fromEntries(needs.map((n) => [n.id, n]));

    it('pack sizes round up and leave leftovers', () => {
        const n = keyed(computeNeeds(meals, recipes, registry, []))['chicken-breast'];
        // 3 each × 1/2 lb + 1 lb = 2.5 lb, sold in 2 lb packs: buy 4 lb, 1.5 lb left over.
        expect(n.math).toEqual(
            jasmine.objectContaining({
                base: 'lb',
                usedQty: 2.5,
                packs: 2,
                buyQty: 4,
                leftoverQty: 1.5,
            }),
        );
    });

    it('stock is used first; amounts without a quantity count as none', () => {
        const stock = [
            { id: 's1', ingredientId: 'chicken-breast', qty: '1', unit: 'lb' },
            { id: 's2', ingredientId: 'egg', qty: '', unit: '' },
            { id: 's3', ingredientId: 'egg', qty: '12', unit: '' },
        ];
        const n = keyed(computeNeeds(meals, recipes, registry, stock));
        expect(n['chicken-breast'].math?.buyQty).toBe(2); // need 1.5 more: one 2 lb pack
        expect(n['chicken-breast'].math?.leftoverQty).toBe(0.5);
        expect(n['egg'].math?.buyQty).toBe(0);
        expect(n['egg'].math?.leftoverQty).toBe(9);
        expect(n['rice'].math).toBeNull(); // no pack size, nothing in stock: as the recipes add up
    });

    it('the list shows buy vs use, and lists covered items separately', () => {
        const list = buildGroceryList(meals, recipes, registry, [
            { id: 's', ingredientId: 'egg', qty: '12', unit: '' },
        ]);
        const chicken = list.groceries.find((l) => l.id === 'chicken-breast');
        expect(chicken?.amount).toBe('4 lb (2 packs)');
        expect(chicken?.detail).toBe('use 2 1/2 lb, 1 1/2 lb left over');
        expect(list.stored.map((l) => l.id)).toEqual(['egg']);
        expect(list.stored[0].detail).toBe('use 3, have 12 in storage, 9 left over');
        expect(list.groceries.find((l) => l.id === 'rice')?.amount).toBe('1 cup');
    });

    it('stock in a unit that does not convert is noted, not counted', () => {
        const list = buildGroceryList(meals, recipes, registry, [
            { id: 's1', ingredientId: 'rice', qty: '5', unit: 'lb' },
            { id: 's2', ingredientId: 'rice', qty: '1/2', unit: 'cup' },
        ]);
        const rice = list.groceries.find((l) => l.id === 'rice');
        expect(rice?.amount).toBe('1/2 cup');
        expect(rice?.detail).toContain('5 lb in storage');
    });

    it('takeout buys nothing', () => {
        expect(computeNeeds([{ takeout: 'Thai', scale: 1 }], {}, { ingredients: {} }, [])).toEqual(
            [],
        );
    });

    it('a staple on hand covers whatever the meals use', () => {
        const registry: Registry = { ingredients: { cumin: { name: 'cumin', staple: true } } };
        const recipes = byId([recipe('r', [row('cumin', '2', 'tbsp')])]);
        const stock = [{ id: 's', ingredientId: 'cumin', location: 'pantry' as const }];
        const meals = [meal('m', 'r', null, { scale: 3 })];
        const [n] = computeNeeds(meals, recipes, registry, stock);
        expect(n.haveStaple).toBe(true);
        expect(n.math).toBeNull();
        const list = buildGroceryList(meals, recipes, registry, stock);
        expect([list.groceries.length, list.stored.map((l) => l.id)]).toEqual([0, ['cumin']]);
        // Not on hand: listed under staples to check, not to buy.
        expect(buildGroceryList(meals, recipes, registry, []).pantry.map((l) => l.id)).toEqual([
            'cumin',
        ]);
    });

    it('in the pantry, anything but a staple counts by its amount', () => {
        const registry: Registry = { ingredients: { rice: { name: 'rice' } } };
        const recipes = byId([recipe('r', [row('rice', '2', 'cup')])]);
        const stock = [
            { id: 's', ingredientId: 'rice', qty: '1', unit: 'cup', location: 'pantry' as const },
        ];
        const [n] = computeNeeds([meal('m', 'r')], recipes, registry, stock);
        expect(n.haveStaple).toBe(false);
        expect([n.math?.haveQty, n.math?.buyQty]).toEqual([1, 1]);
    });

    it('the amount used reads as one quantity when it can', () => {
        const n = keyed(computeNeeds(meals, recipes, registry, []));
        expect(n['egg'].usedAs).toEqual({ qty: 3, unit: '' });
        expect(n['rice'].usedAs).toEqual({ qty: 1, unit: 'cup' });
    });

    it('sides and scale count, and hidden ingredients are kept off the list', () => {
        const registry: Registry = {
            ingredients: { rice: { name: 'rice' }, water: { name: 'water', notListed: true } },
        };
        const recipes = byId([
            recipe('main', [row('rice', '1', 'cup')]),
            recipe('side', [row('rice', '1/2', 'cup'), row('water', '1', 'cup')]),
        ]);
        const meals = [
            meal('m', 'main', null, { scale: 2, sides: [{ recipeId: 'side', scale: 2 }] }),
        ];
        const list = buildGroceryList(meals, recipes, registry, []);
        expect(list.groceries.map((l) => [l.id, l.amount])).toEqual([['rice', '3 cup']]);
        expect(list.notListed.map((l) => l.id)).toEqual(['water']);
    });
});
