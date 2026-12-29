import { isUncooked, leftoversToPlace, mealEffort, mealServings, needsCookedAnswer } from './meals';
import { byId, meal, recipe } from './testing';

describe('meals', () => {
    it('a main that makes more than a dinner has leftover nights', () => {
        const s = mealServings({ scale: 1 }, { servings: 6 });
        expect(s?.nights).toBe(3);
        expect(s?.leftovers).toBe(2);
    });

    it('desserts make no leftover nights, however many they make', () => {
        const cookies = { category: 'dessert', servings: 36 };
        const s = mealServings({ scale: 1 }, cookies);
        expect(s?.nights).toBe(1);
        expect(s?.leftovers).toBe(0);
        expect(s?.spare).toBe(0);
        expect(leftoversToPlace({ scale: 2 }, cookies)).toBe(0);
    });

    it('true servings win over stated ones, and odd servings are spare', () => {
        const s = mealServings({ scale: 1 }, { servings: 8, trueServings: 5 });
        expect([s?.nights, s?.spare, s?.guessed]).toEqual([2, 1, false]);
        expect(mealServings({ scale: 1 }, { servings: 8 })?.guessed).toBe(true);
        expect(mealServings({ scale: 1 }, {})).toBeNull();
    });

    it('a hard side adds one to the effort, capped at 5', () => {
        const recipes = byId([
            recipe('main', [], { effort: 2 }),
            recipe('big', [], { effort: 5 }),
            recipe('easy', [], { effort: 2 }),
            recipe('hard', [], { effort: 3 }),
            recipe('unset'),
        ]);
        const withSide = (main: string, side: string) =>
            meal('m', main, null, { sides: [{ recipeId: side, scale: 1 }] });
        expect(mealEffort(withSide('main', 'easy'), recipes)).toBe(2);
        expect(mealEffort(withSide('main', 'hard'), recipes)).toBe(3);
        expect(mealEffort(withSide('big', 'hard'), recipes)).toBe(5);
        expect(mealEffort(meal('m', 'unset'), recipes)).toBeNull();
    });

    it('a meal is only a plan until it is marked cooked or skipped', () => {
        const now = '2026-10-28';
        const past = meal('m', 'main', '2026-10-27');
        expect(isUncooked(past)).toBe(true);
        // A planned day that has passed is never assumed cooked: it asks.
        expect(needsCookedAnswer(past, now)).toBe(true);
        expect(needsCookedAnswer({ ...past, cookedOn: '2026-10-26' }, now)).toBe(false);
        expect(needsCookedAnswer({ ...past, skipped: true }, now)).toBe(false);
        expect(needsCookedAnswer(meal('m', 'main', now), now)).toBe(false);
        expect(needsCookedAnswer(meal('m', 'main'), now)).toBe(false);
        expect(
            isUncooked({
                id: 't',
                takeout: 'Thai',
                cycle: '2026-10-26',
                date: '2026-10-27',
                scale: 1,
            }),
        ).toBe(false);
    });
});
