import {
    aliasProblem,
    likelyDuplicates,
    matchIngredient,
    normalizeName,
    suggestIngredients,
} from './match';
import { IngredientInfo, Registry } from './model';

describe('match', () => {
    const registry: Registry = {
        ingredients: {
            'chicken-breast': { name: 'chicken breast' },
            'black-pepper': { name: 'pepper', aliases: ['black pepper'] },
            tortilla: { name: 'tortilla' },
            'large-tortilla': { name: 'large tortilla' },
            tomato: { name: 'tomato' },
            berry: { name: 'raspberry' },
            'fresh-parsley': { name: 'fresh parsley' },
            'dried-basil': { name: 'dried basil' },
            jalapeno: { name: 'jalapeno' },
            'ground-beef': { name: 'ground beef' },
        },
    };

    it('normalizing drops prep words and plurals, keeps words that change the purchase', () => {
        expect(normalizeName('Boneless, Skinless Chicken Breasts (about 2 lbs)')).toBe(
            'chicken breast',
        );
        expect(normalizeName('Tomatoes, diced')).toBe('tomato');
        expect(normalizeName('raspberries')).toBe('raspberry');
        expect(normalizeName('fresh parsley, finely chopped')).toBe('fresh parsley');
        expect(normalizeName('Ground Beef')).toBe('ground beef');
        expect(normalizeName('Jalapeño')).toBe('jalapeno');
    });

    it('matches by name, alias, or normalized wording', () => {
        expect(matchIngredient('Chicken Breast', registry)).toEqual({
            id: 'chicken-breast',
            how: 'name',
        });
        expect(matchIngredient('black pepper', registry)).toEqual({
            id: 'black-pepper',
            how: 'alias',
        });
        expect(matchIngredient('boneless skinless chicken breasts', registry)).toEqual({
            id: 'chicken-breast',
            how: 'normalized',
        });
        expect(matchIngredient('raspberries', registry)).toEqual({
            id: 'berry',
            how: 'normalized',
        });
    });

    it('ambiguous or different purchases are not matched automatically', () => {
        // "large tortillas" normalizes to "tortilla", which is also what "large tortilla" normalizes to.
        expect(matchIngredient('large tortillas', registry)).toBeNull();
        expect(matchIngredient('parsley', registry)).toBeNull();
        expect(matchIngredient('fresh basil', registry)).toBeNull();
    });

    it('suggestions rank close names first', () => {
        expect(
            suggestIngredients('jalepeno peppers', registry).some((s) => s.id === 'jalapeno'),
        ).toBe(true);
        expect(suggestIngredients('parsley', registry)[0]?.id).toBe('fresh-parsley');
        expect(
            suggestIngredients('large tortillas', registry)
                .map((s) => s.id)
                .sort(),
        ).toEqual(['large-tortilla', 'tortilla']);
        expect(suggestIngredients('maple syrup', registry)).toEqual([]);
    });

    const pairs = (ingredients: Record<string, IngredientInfo>) =>
        likelyDuplicates(Object.entries(ingredients).map(([id, info]) => ({ id, info }))).map(
            ([a, b]) => [a.id, b.id].sort().join('|'),
        );

    it('likely duplicates: a variant ending in the same thing is flagged, a different product is not', () => {
        expect(pairs(registry.ingredients)).toEqual(['large-tortilla|tortilla']);
        expect(
            pairs({
                butter: { name: 'butter' },
                'salted-butter': { name: 'salted butter' },
                garlic: { name: 'garlic' },
                'garlic-powder': { name: 'garlic powder' },
                yeast: { name: 'yeast' },
                'instant-dry-yeast': { name: 'instant dry yeast' },
            }),
        ).toEqual(['butter|salted-butter', 'instant-dry-yeast|yeast']);
        // Confirmed separate on either side: not flagged.
        expect(
            pairs({
                butter: { name: 'butter' },
                'salted-butter': { name: 'salted butter', separateFrom: ['butter'] },
            }),
        ).toEqual([]);
    });

    it('an alias must be new, and not another ingredient’s name or alias', () => {
        expect(aliasProblem('Black Pepper', 'black-pepper', registry)).toBe(
            'Already a name for this ingredient',
        );
        expect(aliasProblem('tortilla', 'large-tortilla', registry)).toBe(
            'Already used by "tortilla"',
        );
        expect(aliasProblem('flour tortilla', 'tortilla', registry)).toBeNull();
    });
});
