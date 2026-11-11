import { Cooked, Registry } from './model';
import { MealSuggestion, fillCycle, suggestMeals } from './suggest';
import { byId, cooked, meal, recipe, row } from './testing';

describe('suggest', () => {
    const registry: Registry = {
        ingredients: {
            chicken: { name: 'chicken', purchase: { qty: '2', unit: 'lb' } },
            rice: { name: 'rice' },
            tortilla: { name: 'tortilla' },
            beef: { name: 'beef' },
            salt: { name: 'salt', staple: true },
            lemon: { name: 'lemon' },
        },
    };
    const recipes = [
        recipe(
            'chicken-rice',
            [row('chicken', '1', 'lb'), row('rice', '1', 'cup'), row('salt', '1', 'tsp')],
            { tags: ['chicken'] },
        ),
        recipe('chicken-wraps', [row('chicken', '1', 'lb'), row('tortilla', '4')], {
            tags: ['chicken'],
        }),
        recipe('beef-tacos', [row('beef', '1', 'lb'), row('tortilla', '4'), row('lemon', '1')], {
            tags: ['beef'],
        }),
        recipe('lemon-cake', [row('lemon', '2')], { category: 'dessert' }),
    ];
    const base = {
        recipes,
        recipesById: byId(recipes),
        registry,
        stock: [],
        cooked: [] as Cooked[],
        now: '2026-10-26',
        weights: { cost: 1, variety: 1, recency: 1 },
    };
    const names = (ranked: MealSuggestion[]) => ranked.map((s) => s.recipe.id);
    const find = (ranked: MealSuggestion[], id: string) => ranked.find((s) => s.recipe.id === id)!;

    it('only mains not already picked are suggested', () => {
        expect(names(suggestMeals({ ...base, picked: [] }))).not.toContain('lemon-cake');
        expect(
            names(suggestMeals({ ...base, picked: [meal('m1', 'chicken-rice')] })),
        ).not.toContain('chicken-rice');
    });

    it('a protein already picked counts against a meal', () => {
        const weights = { cost: 0, variety: 1, recency: 0 };
        const afterBeef = suggestMeals({ ...base, weights, picked: [meal('m1', 'beef-tacos')] });
        expect(find(afterBeef, 'chicken-wraps').sameProtein).toBe(0);
        const afterChicken = suggestMeals({
            ...base,
            weights,
            picked: [meal('m1', 'chicken-rice')],
        });
        expect(find(afterChicken, 'chicken-wraps').score).toBe(3 - 0.5);
    });

    it('leftover chicken from a 2 lb pack makes the other chicken meal nearly free', () => {
        const ranked = suggestMeals({ ...base, picked: [meal('m1', 'chicken-rice')] });
        const wraps = find(ranked, 'chicken-wraps');
        expect(wraps.extra).toBe(1); // just tortillas: the second pound of chicken is already in the pack
        expect(wraps.shared).toEqual(['chicken']);
        expect(find(ranked, 'beef-tacos').extra).toBe(3);
    });

    it('what is in stock costs nothing to use', () => {
        const stock = [{ id: 's', ingredientId: 'beef', qty: '1', unit: 'lb' }];
        expect(find(suggestMeals({ ...base, stock, picked: [] }), 'beef-tacos').extra).toBe(2);
    });

    it('ratings lift a recipe and recent cooking holds it back', () => {
        const history = [
            cooked('r1', 'beef-tacos', '2026-10-01', { Eric: 5, Sarah: 5 }),
            cooked('r2', 'chicken-rice', '2026-10-24', { Eric: 5, Sarah: 5 }),
        ];
        const score = (recency: number, id: string) =>
            find(
                suggestMeals({
                    ...base,
                    weights: { ...base.weights, recency },
                    picked: [],
                    cooked: history,
                }),
                id,
            );
        const tacos = score(1, 'beef-tacos');
        expect(tacos.rating).toBe(5);
        // Tacos were made 25 days ago: barely held back. Chicken and rice two days ago: the full penalty of 2.
        expect(score(0, 'beef-tacos').score - tacos.score).toBeLessThan(0.5);
        expect(score(0, 'chicken-rice').score - score(1, 'chicken-rice').score).toBe(2);
    });

    it('fill picks one at a time and avoids repeating a meal', () => {
        const chosen = fillCycle({ ...base, picked: [], count: 3 });
        expect(chosen.length).toBe(3);
        expect(new Set(chosen).size).toBe(3);
    });

    it('fill counts the dinners a batch covers, leftovers included', () => {
        expect(fillCycle({ ...base, picked: [], count: 3, nights: () => 2 }).length).toBe(2);
    });
});
