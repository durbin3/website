import {
    guessStepIngredients,
    splitAmounts,
    stepIngredientsOf,
    stepLines,
    unitChoices,
} from './steps';
import { line } from './testing';
import { BUILTIN_CONVERSIONS, unitGraph } from './units';

describe('steps', () => {
    const edges = unitGraph(BUILTIN_CONVERSIONS);
    const edgesOf = () => edges;

    it('a partial use says how much is left; a later use with no amount takes the rest', () => {
        const ings = [line('olive-oil', '3', 'tbsp', 'olive oil')];
        const [first, second] = stepLines(
            [[{ id: 'olive-oil', quantity: '1', unit: 'tbsp' }], [{ id: 'olive-oil' }]],
            ings,
            { edgesOf },
        );
        expect([first[0].qty, first[0].unit, first[0].rest]).toEqual([
            1,
            'tbsp',
            { qty: 2, unit: 'tbsp' },
        ]);
        expect([second[0].qty, second[0].rest]).toEqual([2, null]);
    });

    it('uses in another unit count against the ingredient, and scale with the recipe', () => {
        const ings = [line('butter', '1/2', 'cup', 'butter')];
        const [[use]] = stepLines([[{ id: 'butter', quantity: '2', unit: 'tbsp' }]], ings, {
            edgesOf,
            scale: 2,
        });
        expect(use.qty).toBe(4);
        expect(use.rest?.qty).toBe(3 / 4);
    });

    it('an ingredient already used up is listed without an amount', () => {
        const ings = [line('lemon', '1', '', 'lemon')];
        const [a, b] = stepLines(
            [[{ id: 'lemon', note: 'zest' }], [{ id: 'lemon', note: 'juice' }]],
            ings,
            { edgesOf },
        );
        expect(a[0].qty).toBe(1);
        expect(b[0].qty).toBeNull();
        expect(b[0].note).toBe('juice');
    });

    it('amounts that are not numbers are shown as written', () => {
        const ings = [line('salt', '', '', 'salt', { note: 'to taste' })];
        const [[use]] = stepLines([[{ id: 'salt' }]], ings, { edgesOf });
        expect([use.qty, use.text, use.note]).toEqual([null, '', 'to taste']);
    });

    it('unit choices offer readable amounts only', () => {
        const units = unitChoices(1, 'tbsp', edges).map((c) => c.unit);
        expect(units).toContain('tsp');
        expect(units).toContain('ml');
        // 1/16 cup is not a measure anyone has.
        expect(units).not.toContain('cup');
    });

    it('guesses match names, prefer the longer name, and read amounts written before them', () => {
        const recipe = {
            steps: [
                'Season the salmon with seasoning salt.',
                'Heat 1 tablespoon of olive oil, then add the chopped parsley.',
            ],
        };
        const ings = [
            line('salmon', '4', '', 'salmon fillet'),
            line('seasoning-salt', '1', 'tsp', 'seasoning salt'),
            line('salt', '', '', 'salt'),
            line('olive-oil', '3', 'tbsp', 'olive oil'),
            line('parsley', '1', 'tbsp', 'fresh parsley'),
        ];
        const [one, two] = guessStepIngredients(recipe, ings, { ingredients: {} });
        // Salt inside "seasoning salt" is not salt; "salmon" alone is not "salmon fillet".
        expect(one.map((u) => u.id)).toEqual(['seasoning-salt']);
        expect(two).toEqual([{ id: 'olive-oil', quantity: '1', unit: 'tbsp' }, { id: 'parsley' }]);
    });

    it('the same name on several ingredients goes to the first one not mentioned yet', () => {
        const recipe = { steps: ['Add the butter.', 'Mix butter and sugar.'] };
        const ings = [
            line('dough-butter', '1/3', 'cup', 'butter'),
            line('filling-butter', '1/2', 'cup', 'butter'),
            line('sugar', '1', 'cup', 'sugar'),
        ];
        const [one, two] = guessStepIngredients(recipe, ings, { ingredients: {} });
        expect(one.map((u) => u.id)).toEqual(['dough-butter']);
        expect(two.map((u) => u.id)).toEqual(['filling-butter', 'sugar']);
    });

    it('stored step uses win only when there is one list per step', () => {
        const ings = [line('sugar', '1', 'cup', 'sugar')];
        const stored = [[{ id: 'sugar', quantity: '1/2', unit: 'cup' }], []];
        expect(
            stepIngredientsOf({ steps: ['Mix.', 'Bake.'], stepIngredients: stored }, ings, {
                ingredients: {},
            }),
        ).toBe(stored);
        // Out of line with the steps: guessed from the text instead.
        expect(
            stepIngredientsOf({ steps: ['Add sugar.'], stepIngredients: stored }, ings, {
                ingredients: {},
            }),
        ).toEqual([[{ id: 'sugar' }]]);
    });

    it('amounts in step text are split out so they can be converted', () => {
        const text = 'Heat 1 tablespoon of oil and 1 1/2 cups broth for 2-3 minutes.';
        const parts = splitAmounts(text);
        expect(parts.filter((p) => typeof p !== 'string')).toEqual([
            { qty: 1, unit: 'tbsp', text: '1 tablespoon' },
            { qty: 1.5, unit: 'cup', text: '1 1/2 cups' },
        ]);
        expect(parts.map((p) => (typeof p === 'string' ? p : p.text)).join('')).toBe(text);
    });
});
