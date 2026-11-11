import {
    BUILTIN_CONVERSIONS,
    combineAmounts,
    knownConversionsFor,
    showUnitFor,
    unitGraph,
    unitGroupCount,
} from './units';

describe('units', () => {
    const butterEdges = unitGraph([
        ...BUILTIN_CONVERSIONS,
        { qty: '1/2', unit: 'cup', equals: '1', toUnit: 'stick' },
    ]);
    const sticksThenTbsp = [{ unit: 'stick', from: { qty: '1/2', unit: 'cup' } }, { unit: 'tbsp' }];

    it('show-in rules: sticks from 1/2 cup, tbsp below', () => {
        expect(showUnitFor(1, 'cup', sticksThenTbsp, butterEdges)).toBe('stick');
        expect(showUnitFor(8, 'tbsp', sticksThenTbsp, butterEdges)).toBe('stick');
        expect(showUnitFor(1 / 4, 'cup', sticksThenTbsp, butterEdges)).toBe('tbsp');
        expect(showUnitFor(2, 'tsp', sticksThenTbsp, butterEdges)).toBe('tbsp');
        // Order doesn't matter: the largest threshold reached wins.
        expect(showUnitFor(1, 'cup', [...sticksThenTbsp].reverse(), butterEdges)).toBe('stick');
        // No rules, or units that don't convert: as written.
        expect(showUnitFor(1, 'cup', [], butterEdges)).toBeNull();
        expect(showUnitFor(2, '', sticksThenTbsp, butterEdges)).toBeNull();
        // A threshold in the rule's own unit.
        expect(
            showUnitFor(1, 'tbsp', [{ unit: 'cup', from: { qty: '1/4' } }], butterEdges),
        ).toBeNull();
    });

    it('totals read in the show-in unit, unless a sold-as unit applies', () => {
        const amounts = new Map([
            ['cup', 3 / 4],
            ['tbsp', 2],
        ]);
        expect(combineAmounts(amounts, butterEdges, null, sticksThenTbsp)).toEqual([
            [{ qty: 1.75, unit: 'stick' }],
        ]);
        expect(combineAmounts(new Map([['tbsp', 3]]), butterEdges, null, sticksThenTbsp)).toEqual([
            [{ qty: 3, unit: 'tbsp' }],
        ]);
        expect(combineAmounts(amounts, butterEdges, 'lb', sticksThenTbsp)).toEqual(
            combineAmounts(amounts, butterEdges, 'lb'),
        );
    });

    it('conversions chain, and kitchen amounts read in one or two natural parts', () => {
        const edges = unitGraph(BUILTIN_CONVERSIONS);
        // tsp and cup combine through tbsp.
        const mixed = new Map([
            ['tsp', 3],
            ['cup', 1 / 2],
        ]);
        expect(combineAmounts(mixed, edges)).toEqual([
            [
                { qty: 0.5, unit: 'cup' },
                { qty: 1, unit: 'tbsp' },
            ],
        ]);
        // Counts round up to whole numbers; units that don't convert stay side by side.
        expect(combineAmounts(new Map([['', 2.5]]), edges)).toEqual([[{ qty: 3, unit: '' }]]);
        const apart = new Map([
            ['', 1],
            ['clove', 8],
        ]);
        expect(combineAmounts(apart, edges).length).toBe(2);
    });

    it('unrelated units need a conversion; related units get the standard one filled in', () => {
        expect(unitGroupCount(['cup', 'tbsp'], BUILTIN_CONVERSIONS)).toBe(1);
        expect(unitGroupCount(['cup', 'lb'], BUILTIN_CONVERSIONS)).toBe(2);
        expect(knownConversionsFor(['tbsp', 'cup'])).toEqual([
            { qty: '1', unit: 'cup', equals: '16', toUnit: 'tbsp' },
        ]);
        expect(
            knownConversionsFor(
                ['tbsp', 'cup'],
                [{ qty: '1', unit: 'cup', equals: '16', toUnit: 'tbsp' }],
            ),
        ).toEqual([]);
        expect(knownConversionsFor(['cup', 'clove'])).toEqual([]);
    });
});
