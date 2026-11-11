import { buildGroceryList } from './grocery';
import { Registry, StockItem } from './model';
import { computeNeeds } from './needs';
import { applyStockChanges, cookingChanges, reverseStockChanges, shoppingChanges } from './stock';
import { byId, meal, recipe, row } from './testing';

describe('stock', () => {
    const registry: Registry = {
        ingredients: {
            chicken: {
                name: 'chicken',
                purchase: { qty: '2', unit: 'lb' },
                shelfLifeDays: 2,
                thaw: true,
                conversions: [{ qty: '1', unit: '', equals: '1/2', toUnit: 'lb' }],
            },
            egg: { name: 'egg', shelfLifeDays: 21 },
            rice: { name: 'rice' },
            salt: { name: 'salt', staple: true },
            water: { name: 'water', notListed: true },
        },
    };
    const recipes = byId([
        recipe('dinner', [
            row('chicken', '3'),
            row('egg', '2'),
            row('rice', '1', 'cup'),
            row('salt', '1', 'tsp'),
            row('water', '2', 'cup'),
        ]),
        recipe('side', [row('rice', '1/2', 'cup'), row('egg', '1')]),
    ]);
    const meals = [meal('m', 'dinner', null, { sides: [{ recipeId: 'side', scale: 1 }] })];
    const ids = () => {
        let n = 0;
        return () => `new-${++n}`;
    };
    const summary = (stock: StockItem[]) =>
        stock
            .map(
                (s) =>
                    `${s.ingredientId}:${s.qty ?? ''} ${s.unit ?? ''}:${s.location ?? ''}:${s.added ?? ''}`,
            )
            .sort();

    it('done shopping adds the bought amount of every ticked line, and only those', () => {
        const before: StockItem[] = [
            {
                id: 'e',
                ingredientId: 'egg',
                qty: '1',
                unit: '',
                location: 'fridge',
                added: '2026-10-11',
            },
        ];
        const needs = computeNeeds(meals, recipes, registry, before);
        const changes = shoppingChanges(
            needs,
            new Set(['chicken', 'egg', 'salt', 'water']),
            before,
            '2026-10-25',
            ids(),
        );
        expect(summary(applyStockChanges(before, changes))).toEqual([
            'chicken:2 lb:freezer:2026-10-25', // 3 breasts = 1.5 lb, sold in 2 lb packs; thaw meat goes to the freezer
            'egg:1 :fridge:2026-10-11', // what was there stays as its own batch
            'egg:2 :fridge:2026-10-25', // 3 needed, 1 on hand: 2 bought, kept with the other eggs
            'salt: :pantry:2026-10-25', // a ticked staple becomes "have it"
            // rice was not ticked, and water is left off the list: neither is added
        ]);
    });

    it('after shopping, ticked lines are covered and unticked lines stay on the list', () => {
        const needs = computeNeeds(meals, recipes, registry, []);
        const stock = applyStockChanges(
            [],
            shoppingChanges(needs, new Set(['chicken', 'egg', 'salt']), [], '2026-10-25', ids()),
        );
        const list = buildGroceryList(meals, recipes, registry, stock);
        expect(list.groceries.map((l) => l.id)).toEqual(['rice']);
        expect(list.pantry).toEqual([]);
    });

    it('a line with no pack size or stock adds exactly what the meals use', () => {
        const needs = computeNeeds(meals, recipes, registry, []);
        const stock = applyStockChanges(
            [],
            shoppingChanges(needs, new Set(['rice']), [], '2026-10-25', ids()),
        );
        expect(summary(stock)).toEqual(['rice:1 1/2 cup:pantry:2026-10-25']);
    });

    const full: StockItem[] = [
        {
            id: 'c-freezer',
            ingredientId: 'chicken',
            qty: '4',
            unit: 'lb',
            location: 'freezer',
            added: '2026-10-25',
        },
        {
            id: 'c-fridge',
            ingredientId: 'chicken',
            qty: '1',
            unit: 'lb',
            location: 'fridge',
            added: '2026-10-25',
        },
        {
            id: 'e-new',
            ingredientId: 'egg',
            qty: '12',
            unit: '',
            location: 'fridge',
            added: '2026-10-25',
        },
        {
            id: 'e-old',
            ingredientId: 'egg',
            qty: '2',
            unit: '',
            location: 'fridge',
            added: '2026-10-11',
        },
        { id: 'r', ingredientId: 'rice', qty: '1', unit: 'cup', location: 'pantry' },
        { id: 's', ingredientId: 'salt', location: 'pantry' },
        { id: 'note', ingredientId: 'rice', qty: '', unit: '', location: 'pantry' },
    ];
    const parts = [
        { recipeId: 'dinner', scale: 2 },
        { recipeId: 'side', scale: 2 },
    ];

    it('cooking takes the ingredients out at the scale it was made, sides included', () => {
        const after = applyStockChanges(full, cookingChanges(parts, recipes, registry, full));
        const left = Object.fromEntries(after.map((s) => [s.id, s.qty]));
        // 6 chicken breasts = 3 lb: the fridge pound first, then 2 lb from the freezer.
        expect(left['c-fridge']).toBeUndefined();
        expect(left['c-freezer']).toBe('2');
        // 6 eggs: the older 2 first, then 4 of the new dozen.
        expect(left['e-old']).toBeUndefined();
        expect(left['e-new']).toBe('8');
        // 3 cups of rice against 1 cup on hand: used up, never negative.
        expect(after.some((s) => s.id === 'r')).toBe(false);
        // Staples and notes without an amount are left alone.
        expect(after.some((s) => s.id === 's')).toBe(true);
        expect(after.some((s) => s.id === 'note')).toBe(true);
    });

    it('undo puts back exactly what cooking took', () => {
        const changes = cookingChanges(parts, recipes, registry, full);
        const after = applyStockChanges(full, changes);
        const back = reverseStockChanges(after, changes);
        expect(back).not.toBeNull();
        expect(summary(applyStockChanges(after, back!))).toEqual(summary(full));
    });

    it('undo refuses when someone has edited that stock since', () => {
        const changes = cookingChanges(parts, recipes, registry, full);
        const after = applyStockChanges(full, changes);
        const edited = after.map((s) => (s.id === 'e-new' ? { ...s, qty: '7' } : s));
        expect(reverseStockChanges(edited, changes)).toBeNull();
        // An item cooking used up, since re-added by hand, also blocks the undo.
        expect(reverseStockChanges([...after, full[1]], changes)).toBeNull();
    });

    it('stock in a unit that does not convert is not touched', () => {
        const odd: StockItem[] = [
            { id: 'bag', ingredientId: 'rice', qty: '5', unit: 'lb', location: 'pantry' },
        ];
        expect(cookingChanges(parts, recipes, registry, odd)).toEqual([]);
    });
});
