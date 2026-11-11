import { daysSinceMade, formatRating, lastMade, recentCooked, recipeRatings } from './ratings';
import { cooked } from './testing';

describe('ratings', () => {
    const history = [
        cooked('old', 'x', '2026-10-18', { Eric: 4, Sarah: 5 }),
        cooked('week', 'x', '2026-10-22', { Eric: 2 }),
        cooked('unrated', 'x', '2026-10-24'),
        cooked('other', 'y', '2026-10-26', { Sarah: 1 }),
    ];

    it('a recipe-page rating goes on the time it was made in the last week, else none', () => {
        expect(recentCooked(history, 'x', '2026-10-27')?.id).toBe('unrated');
        expect(recentCooked(history, 'x', '2026-10-31')).toBeNull();
        expect(recentCooked(history, 'never', '2026-10-27')).toBeNull();
    });

    it('a rating is the plain average of every score, with per-person averages and history newest first', () => {
        const r = recipeRatings(history, 'x');
        expect(r.average).toBeCloseTo(11 / 3);
        expect(r.byPerson).toEqual({ Eric: 3, Sarah: 5 });
        expect(r.times).toBe(2);
        expect(r.history.map((h) => h.id)).toEqual(['week', 'old']);
        expect(formatRating(r.average)).toBe('3.7');
        expect(recipeRatings(history, 'never').average).toBeNull();
    });

    it('last made reads from what was cooked, not from the plan', () => {
        expect(lastMade(history, 'x', '2026-10-27')).toBe('2026-10-24');
        expect(daysSinceMade(history, 'x', '2026-10-27')).toBe(3);
        expect(daysSinceMade([], 'x', '2026-10-27')).toBeNull();
    });
});
