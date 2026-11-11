import { addDays, daysBetween } from './dates';
import { Cooked } from './model';

// Ratings live on cooked records (each time a recipe was actually made), one 1-5 score per
// person. A recipe's rating is the plain average of every score it got.

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export interface RatingEntry {
    id: string;
    date: string;
    ratings: Record<string, number>;
    note: string;
}

export interface RecipeRatings {
    average: number | null;
    byPerson: Record<string, number | null>;
    times: number;
    /** Newest first. */
    history: RatingEntry[];
}

export function recipeRatings(cooked: Cooked[], recipeId: string): RecipeRatings {
    const history = cooked
        .filter((c) => c.recipeId === recipeId && c.ratings && Object.keys(c.ratings).length)
        .sort((a, b) => b.date.localeCompare(a.date))
        .map((c) => ({ id: c.id, date: c.date, ratings: c.ratings!, note: c.ratingNote ?? '' }));
    const scores = history.flatMap((h) => Object.values(h.ratings));
    const people = [...new Set(history.flatMap((h) => Object.keys(h.ratings)))];
    const byPerson = Object.fromEntries(
        people.map((p) => [p, mean(history.map((h) => h.ratings[p]).filter((x) => x != null))]),
    );
    return { average: mean(scores), byPerson, times: history.length, history };
}

export const formatRating = (n: number | null | undefined) =>
    n == null ? '' : (Math.round(n * 10) / 10).toFixed(1);

/** The date a recipe was last made (as a main) before `now`, or null if never. */
export function lastMade(cooked: Cooked[], recipeId: string, now: string): string | null {
    const dates = cooked.filter((c) => c.recipeId === recipeId && c.date <= now).map((c) => c.date);
    return dates.sort().at(-1) ?? null;
}

/** Days since a recipe was last made before today, or null if never. */
export function daysSinceMade(cooked: Cooked[], recipeId: string, now: string): number | null {
    const dates = cooked.filter((c) => c.recipeId === recipeId && c.date < now).map((c) => c.date);
    const last = dates.sort().at(-1);
    return last ? daysBetween(last, now) : null;
}

/**
 * The cooked record a rating given on the recipe page belongs to: the latest time it was
 * made in the last week (up to today). Null means it has not been made this week, so the
 * page asks to mark it cooked today instead of guessing.
 */
export function recentCooked(cooked: Cooked[], recipeId: string, now: string): Cooked | null {
    const weekAgo = addDays(now, -6);
    return (
        cooked
            .filter((c) => c.recipeId === recipeId && c.date >= weekAgo && c.date <= now)
            .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null
    );
}
