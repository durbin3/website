import { fillKnownConversions, linkRecipe, mergeIngredient } from './link';
import { Recipe, Registry, StockItem } from './model';
import { recipe, row } from './testing';

describe('link', () => {
    const named = (
        id: string,
        item: string,
        quantity = '1',
        unit = '',
    ): Recipe['ingredients'][number] => ({
        id,
        group: '',
        original: null,
        modified: { quantity, unit, item, ingredientId: null, note: '' },
    });

    it('saving links names to the registry and creates entries for new ones', () => {
        const registry: Registry = {
            ingredients: {
                'black-pepper': { name: 'pepper', aliases: ['black pepper'] },
                egg: { name: 'egg' },
            },
        };
        const draft = recipe('r', [
            named('a', 'Black Pepper'),
            named('b', 'Large Eggs, beaten'),
            named('c', 'Smoked Paprika'),
            row('egg', '2'),
        ]);
        const { recipe: linked, registry: after, created } = linkRecipe(draft, registry);
        expect(linked.ingredients.map((i) => (i.modified ?? i.original)?.ingredientId)).toEqual([
            'black-pepper',
            'egg',
            'smoked-paprika',
            'egg',
        ]);
        // The name keeps the capitals it was typed with, and `item` is not stored.
        expect(after.ingredients['smoked-paprika']).toEqual({ name: 'Smoked Paprika' });
        expect(created).toEqual(['smoked-paprika']);
        expect(linked.ingredients[0].modified).toEqual({
            quantity: '1',
            unit: '',
            ingredientId: 'black-pepper',
            note: '',
        });
        // The registry passed in is not changed.
        expect(Object.keys(registry.ingredients)).toEqual(['black-pepper', 'egg']);
    });

    it('a new name whose id is taken gets a numbered id; the same new name twice is one ingredient', () => {
        const registry: Registry = { ingredients: { 'pie-crust': { name: 'double pie crust' } } };
        const { recipe: linked, created } = linkRecipe(
            recipe('r', [named('a', 'pie crust'), named('b', 'Pie Crust')]),
            registry,
        );
        expect(created).toEqual(['pie-crust-2']);
        expect(linked.ingredients.map((i) => i.modified?.ingredientId)).toEqual([
            'pie-crust-2',
            'pie-crust-2',
        ]);
    });

    it('an ingredient used in related units gets the standard conversion', () => {
        const registry: Registry = {
            ingredients: { butter: { name: 'butter' }, egg: { name: 'egg' } },
        };
        const recipes = [
            recipe('a', [row('butter', '1', 'cup'), row('egg', '2')]),
            recipe('b', [row('butter', '2', 'tbsp')]),
        ];
        expect(fillKnownConversions(registry, recipes)).toEqual({
            butter: {
                name: 'butter',
                conversions: [{ qty: '1', unit: 'cup', equals: '16', toUnit: 'tbsp' }],
            },
        });
    });

    it('merging repoints recipes and stock, keeps the old names as aliases, and combines settings', () => {
        const registry: Registry = {
            ingredients: {
                butter: { name: 'butter', section: 'dairy', separateFrom: ['margarine'] },
                'salted-butter': {
                    name: 'Salted Butter',
                    aliases: ['salty butter'],
                    staple: true,
                    shelfLifeDays: 30,
                    section: 'other',
                },
                margarine: { name: 'margarine', separateFrom: ['butter', 'salted-butter'] },
            },
        };
        const recipes = [
            recipe('toast', [row('salted-butter', '1', 'tbsp')]),
            recipe('cake', [row('butter', '1', 'cup')]),
            recipe('salad'),
        ];
        const stock: StockItem[] = [
            { id: 's1', ingredientId: 'salted-butter', location: 'fridge' },
            { id: 's2', ingredientId: 'margarine', qty: '1', unit: 'lb' },
        ];
        const merged = mergeIngredient('salted-butter', 'butter', registry, recipes, stock);

        expect(merged.recipes.map((r) => [r.id, r.ingredients[0].original?.ingredientId])).toEqual([
            ['toast', 'butter'],
        ]);
        expect(merged.stock).toEqual([{ id: 's1', ingredientId: 'butter', location: 'fridge' }]);
        expect(merged.ingredients['butter']).toEqual({
            name: 'butter',
            aliases: ['Salted Butter', 'salty butter'],
            section: 'dairy', // the kept ingredient wins a conflict
            staple: true,
            shelfLifeDays: 30,
            // Now used in cups and tablespoons, so the standard conversion is filled in.
            conversions: [{ qty: '1', unit: 'cup', equals: '16', toUnit: 'tbsp' }],
            separateFrom: ['margarine'],
        });
        // Marks pointing at the old id now point at the kept one, without duplicates.
        expect(merged.ingredients['margarine'].separateFrom).toEqual(['butter']);
        expect(() => mergeIngredient('nope', 'butter', registry, recipes, stock)).toThrow();
    });
});
