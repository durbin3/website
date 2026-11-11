import { Meal, Registry } from './model';
import {
    buildRecommendation,
    cycleDays,
    cycleWarnings,
    freeDays,
    hungarian,
    recommend,
    recommendationStillFits,
    suggestLeftovers,
} from './schedule';
import { CYCLE, byId, meal, recipe, row } from './testing';

describe('schedule', () => {
    const settings = {
        dayEffort: { mon: 2, tue: 2, wed: 2, thu: 2, fri: 2, sat: 5, sun: 5 },
        noCookDays: ['fri' as const],
        weights: { effort: 1, freshness: 1, variety: 1 },
    };
    const days = cycleDays(CYCLE, settings);
    const now = '2026-10-26';

    const dish = (id: string, effort: number, tags: string[], ingredients: string[] = []) =>
        recipe(
            id,
            ingredients.map((i) => row(i, '1')),
            { effort, tags },
        );
    const recipesById = byId([
        dish('lasagna', 5, ['pasta']),
        dish('tacos', 2, ['beef'], ['cilantro']),
        dish('stirfry', 2, ['chicken'], ['chicken-breast']),
        dish('soup', 1, ['chicken']),
    ]);
    const registry: Registry = {
        ingredients: {
            cilantro: { name: 'cilantro', shelfLifeDays: 5 },
            'chicken-breast': { name: 'chicken breast', shelfLifeDays: 2, thaw: true },
        },
    };
    const ctx = (meals: Meal[]) => ({ meals, days, now, recipesById, registry, settings });

    it('cycle days count from the Sunday shopping trip', () => {
        expect(days.length).toBe(14);
        expect([days[0].date, days[0].age, days[0].budget]).toEqual(['2026-10-26', 1, 2]);
        expect(days[4].budget).toBeNull(); // Friday: no cooking
        expect([days[13].date, days[13].age]).toEqual(['2026-11-08', 14]);
    });

    it('hungarian finds the cheapest assignment', () => {
        expect(
            hungarian([
                [4, 1, 3],
                [2, 0, 5],
                [3, 2, 2],
            ]),
        ).toEqual([1, 0, 2]);
        expect(hungarian([[1, 9, 9, 9]])).toEqual([0]);
    });

    it('hard meals go on days that allow them, perishables early', () => {
        const rec = recommend({
            ...ctx([meal('a', 'lasagna'), meal('b', 'tacos')]),
            weights: settings.weights,
        });
        expect(['2026-10-31', '2026-11-01', '2026-11-07', '2026-11-08']).toContain(rec['a']!);
        // Cilantro keeps 5 days: tacos by Friday Oct 30 at the latest (and Friday is a no-cook day).
        expect(rec['b']! <= '2026-10-29').toBe(true);
    });

    it('meals sharing a protein are not put on neighbouring days', () => {
        const rec = recommend({
            ...ctx([meal('a', 'stirfry', '2026-10-27'), meal('b', 'soup')]),
            weights: settings.weights,
        });
        expect(['2026-10-26', '2026-10-27', '2026-10-28']).not.toContain(rec['b']!);
    });

    it('more meals than free days leaves the extra without a day', () => {
        const few = {
            ...settings,
            noCookDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const,
        };
        const rec = recommend({
            ...ctx(['a', 'b', 'c'].map((id) => meal(id, 'soup'))),
            days: cycleDays(CYCLE, { ...few, noCookDays: [...few.noCookDays] }),
            weights: few.weights,
        });
        expect(Object.values(rec).filter(Boolean).length).toBe(2);
        expect(Object.values(rec).filter((x) => x === null).length).toBe(1);
    });

    it('a saved recommendation survives following it but not deviating from it', () => {
        const meals = [meal('a', 'lasagna'), meal('b', 'tacos'), meal('c', 'soup')];
        const rec = buildRecommendation(ctx(meals));
        expect(recommendationStillFits(rec, ctx(meals))).toBe(true);

        // Placing a meal on its recommended day keeps the recommendation.
        const followed = meals.map((m) => (m.id === 'a' ? { ...m, date: rec.days['a'] } : m));
        expect(recommendationStillFits(rec, ctx(followed))).toBe(true);

        // Placing a meal elsewhere re-solves.
        const elsewhere = rec.days['b'] === '2026-11-03' ? '2026-11-04' : '2026-11-03';
        const deviated = meals.map((m) => (m.id === 'b' ? { ...m, date: elsewhere } : m));
        expect(recommendationStillFits(rec, ctx(deviated))).toBe(false);

        // So does a new meal, a removed meal, a day with new effort, and new weights.
        expect(recommendationStillFits(rec, ctx([...meals, meal('d', 'soup')]))).toBe(false);
        expect(recommendationStillFits(rec, ctx(meals.slice(1)))).toBe(false);
        const busierMonday = cycleDays(CYCLE, settings, { '2026-10-26': { effort: 5 } });
        expect(recommendationStillFits(rec, { ...ctx(meals), days: busierMonday })).toBe(false);
        const reweighted = { ...settings, weights: { ...settings.weights, effort: 2 } };
        expect(recommendationStillFits(rec, { ...ctx(meals), settings: reweighted })).toBe(false);
    });

    it('a placed meal taken back off its day re-solves', () => {
        const meals = [meal('a', 'lasagna', '2026-10-31'), meal('b', 'tacos')];
        const rec = buildRecommendation(ctx(meals));
        expect(recommendationStillFits(rec, ctx(meals))).toBe(true);
        expect(recommendationStillFits(rec, ctx(meals.map((m) => ({ ...m, date: null }))))).toBe(
            false,
        );
    });

    it('warnings: stale perishables on the meal, thawing the day before', () => {
        const meals = [
            meal('a', 'tacos', '2026-11-03'),
            meal('b', 'stirfry', '2026-10-31'),
            meal('c', 'stirfry', '2026-10-27'),
        ];
        const { byMeal, thaw } = cycleWarnings(ctx(meals));
        expect(byMeal['a']).toEqual(['Cilantro: 9 days old, keeps 5']);
        expect(thaw['2026-10-30']).toEqual(['Thaw chicken breast for stirfry']);
        // Day 2 is within the chicken's 2-day shelf life: still in the fridge.
        expect(thaw['2026-10-26']).toBeUndefined();
        expect(byMeal['b']).toBeUndefined();
    });

    it('a single date can change its effort or whether we cook', () => {
        const custom = cycleDays(CYCLE, settings, {
            '2026-10-27': { effort: 4 },
            '2026-10-30': { cook: true },
            '2026-10-31': { cook: false },
        });
        expect([custom[1].budget, custom[1].custom]).toEqual([4, true]);
        expect([custom[4].budget, custom[4].custom]).toEqual([2, true]); // Friday, normally no cooking
        expect([custom[5].budget, custom[5].custom]).toEqual([null, true]);
        expect(custom[8].budget).toBe(2); // the next Tuesday keeps the usual
        // An override that matches the usual isn't a change.
        expect(cycleDays(CYCLE, settings, { '2026-10-27': { effort: 2 } })[1].custom).toBe(false);
    });

    it('leftover nights take their day and are suggested soon after cooking', () => {
        const withChili = {
            ...recipesById,
            chili: recipe('chili', [], { effort: 2, tags: ['beef'], servings: 8, trueServings: 6 }),
        };
        const made = meal('a', 'chili', '2026-10-27', { leftovers: ['2026-10-28'] });
        // 6 servings, 2 per dinner: cooking night plus 2 leftover nights, one placed.
        expect(freeDays(days, [made], now).some((d) => d.date === '2026-10-28')).toBe(false);
        // Friday is a no-cook day within 4 days, so the other leftover night goes there first.
        expect(suggestLeftovers({ meals: [made], days, now, recipesById: withChili })).toEqual({
            a: ['2026-10-30'],
        });
        expect(
            suggestLeftovers({
                meals: [made],
                days,
                now,
                recipesById: withChili,
                suggested: ['2026-10-30'],
            }),
        ).toEqual({
            a: ['2026-10-29'],
        });

        const tooMany = { ...made, leftovers: ['2026-10-28', '2026-10-29', '2026-11-02'] };
        const { byMeal } = cycleWarnings({ ...ctx([tooMany]), recipesById: withChili });
        expect(byMeal['a'][0]).toContain('3 nights planned, makes 2');
        expect(byMeal['a'][1]).toContain('over 4 days old');
    });

    it('takeout takes its day but is never scheduled', () => {
        const takeout: Meal = { id: 't', takeout: 'Thai', cycle: CYCLE, date: null, scale: 1 };
        const placed = { ...takeout, id: 'p', date: '2026-10-26' };
        const meals = [takeout, placed, meal('a', 'soup')];
        const rec = buildRecommendation(ctx(meals));
        expect('t' in rec.days).toBe(false);
        expect(rec.days['a']).not.toBe('2026-10-26');
        expect(freeDays(days, meals, now).some((d) => d.date === '2026-10-26')).toBe(false);
        // An unscheduled takeout doesn't make the saved suggestion stale.
        expect(recommendationStillFits(rec, ctx(meals))).toBe(true);
        expect(cycleWarnings(ctx(meals))).toEqual({ byMeal: {}, thaw: {} });
    });
});
