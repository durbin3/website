import { buildGroceryList, groceryListText } from './grocery';
import { bySection, normalizeIngredient } from './ingredients';
import { Registry } from './model';
import { byId, meal, recipe, row } from './testing';

describe('ingredients', () => {
    it('the old buy-as unit becomes sold-as without an amount', () => {
        expect(normalizeIngredient({ name: 'butter', buyUnit: 'stick' })).toEqual({
            name: 'butter',
            purchase: { unit: 'stick' },
        });
        // A pack size already set wins.
        expect(
            normalizeIngredient({ name: 'x', buyUnit: 'lb', purchase: { qty: '2', unit: 'oz' } }),
        ).toEqual({
            name: 'x',
            purchase: { qty: '2', unit: 'oz' },
        });
        expect(normalizeIngredient({ name: 'y' })).toEqual({ name: 'y' });
    });

    it('lines group by store section in store order, unknown and missing last as Other', () => {
        const groups = bySection<{ name: string; section?: string }>([
            { name: 'salt', section: 'spices' },
            { name: 'mystery' },
            { name: 'carrot', section: 'produce' },
            { name: 'odd', section: 'nope' },
        ]);
        expect(groups.map((g) => [g.label, g.lines.map((l) => l.name)])).toEqual([
            ['Produce', ['carrot']],
            ['Spices', ['salt']],
            ['Other', ['mystery', 'odd']],
        ]);
    });

    const recipes = byId([
        recipe('cake', [row('butter', '16', 'tbsp'), row('carrot', '2'), row('flour', '1', 'cup')]),
    ]);
    const registry: Registry = {
        ingredients: {
            butter: {
                name: 'butter',
                section: 'dairy',
                purchase: { unit: 'stick' },
                conversions: [{ qty: '8', unit: 'tbsp', equals: '1', toUnit: 'stick' }],
            },
            carrot: { name: 'carrot', section: 'produce' },
            flour: { name: 'flour', section: 'baking', staple: true },
        },
    };
    const meals = [meal('m', 'cake')];

    it('a sold-as unit without an amount totals in that unit', () => {
        const list = buildGroceryList(meals, recipes, registry, []);
        expect(list.groceries.find((l) => l.id === 'butter')?.amount).toBe('2 stick');
    });

    it('copied text lists groceries under their sections, then staples, skipping ticked lines', () => {
        const list = buildGroceryList(meals, recipes, registry, []);
        expect(groceryListText(list)).toBe(
            'Produce\n- Carrot: 2\n\nDairy & eggs\n- Butter: 2 stick\n\nStaples (check before buying)\n- Flour: 1 cup',
        );
        expect(groceryListText(list, (l) => l.id !== 'carrot')).toBe('Produce\n- Carrot: 2');
    });
});
