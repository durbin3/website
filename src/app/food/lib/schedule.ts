// Recommends which day each meal of a shopping cycle should go on, and flags thawing and
// freshness problems with meals already placed.
//
// Cost of a meal on a day = effort over (or well under) what the day allows + perishable
// ingredients near or past their shelf life, weighted by settings.weights, + a variety
// penalty for meals sharing a main protein on the same or neighbouring days. Meals already
// on a day stay put; the rest are assigned to the free days (cookable, not past, no meal or
// leftovers on them) with the Hungarian algorithm, then improved by swapping pairs to
// account for variety. Leftover nights of placed meals are then suggested for the days
// still empty soon after.

import { addDays, cycleDates, daysBetween, formatDay, weekdayKey } from './dates';
import {
    LEFTOVER_DAYS,
    leftoversToPlace,
    mealEffort,
    mealName,
    mealParts,
    mealServings,
} from './meals';
import {
    DayOverride,
    Meal,
    Recommendation,
    RecipesById,
    Registry,
    Settings,
    Weights,
} from './model';
import { activeIngredients, capitalize } from './recipe';

export const PROTEINS = new Set([
    'chicken',
    'beef',
    'pork',
    'turkey',
    'fish',
    'seafood',
    'shrimp',
    'salmon',
    'lamb',
    'vegetarian',
]);
// Cost of leaving a meal with no day, when there are more meals than free days.
const NO_DAY = 1000;

type DaySettings = Pick<Settings, 'dayEffort' | 'noCookDays'>;
type DayWeights = Pick<Weights, 'effort' | 'freshness' | 'variety'>;

export interface CycleDay {
    date: string;
    /** Days since the shopping trip (1-14). */
    age: number;
    effort: number;
    cook: boolean;
    /** Effort allowed; null on no-cook days. */
    budget: number | null;
    /** Changed from the usual for its weekday. */
    custom: boolean;
}

/** The cycle's 14 days. Each takes its weekday's settings unless `overrides` changes that date. */
export function cycleDays(
    cycle: string,
    settings: DaySettings,
    overrides: Record<string, DayOverride> = {},
): CycleDay[] {
    const shopping = addDays(cycle, -1);
    return cycleDates(cycle).map((date) => {
        const key = weekdayKey(date);
        const o = overrides[date] ?? {};
        const effort = o.effort ?? settings.dayEffort[key];
        const cook = o.cook ?? !settings.noCookDays.includes(key);
        const custom =
            (o.effort != null && o.effort !== settings.dayEffort[key]) ||
            (o.cook != null && o.cook === settings.noCookDays.includes(key));
        return {
            date,
            age: daysBetween(shopping, date),
            effort,
            cook,
            budget: cook ? effort : null,
            custom,
        };
    });
}

/** Dates with a meal or leftovers on them. */
export const takenDates = (meals: Meal[]) =>
    new Set(meals.flatMap((m) => (m.date ? [m.date, ...(m.leftovers ?? [])] : [])));

interface Keeps {
    id: string;
    name: string;
    shelf: number;
}

/** What the scheduler needs to know about a meal. */
export interface MealFacts {
    id: string;
    recipeId: string | undefined;
    name: string;
    effort: number | null;
    proteins: Set<string>;
    /** Ingredients that go off. */
    perishables: Keeps[];
    /** Ingredients frozen after their shelf life, so they need thawing. */
    thaws: Keeps[];
}

export function mealFacts(meal: Meal, recipesById: RecipesById, registry: Registry): MealFacts {
    const perishables = new Map<string, Keeps>();
    const thaws = new Map<string, Keeps>();
    const proteins = new Set<string>();
    for (const part of mealParts(meal)) {
        const recipe = recipesById[part.recipeId];
        if (!recipe) continue;
        if (part.recipeId === meal.recipeId)
            for (const t of recipe.tags ?? []) if (PROTEINS.has(t)) proteins.add(t);
        for (const ing of activeIngredients(recipe)) {
            const info = registry.ingredients[ing.ingredientId ?? ''];
            if (!info?.shelfLifeDays || !ing.ingredientId) continue;
            (info.thaw ? thaws : perishables).set(ing.ingredientId, {
                id: ing.ingredientId,
                name: info.name,
                shelf: info.shelfLifeDays,
            });
        }
    }
    return {
        id: meal.id,
        recipeId: meal.recipeId,
        name: mealName(meal, recipesById),
        effort: mealEffort(meal, recipesById),
        proteins,
        perishables: [...perishables.values()],
        thaws: [...thaws.values()],
    };
}

/** Cost of one meal on one day, ignoring other meals. */
export function placementCost(facts: MealFacts, day: CycleDay, weights: DayWeights): number {
    let effort = 0;
    if (facts.effort != null && day.budget != null) {
        const over = facts.effort - day.budget;
        effort = over > 0 ? over * over : 0.25 * -over;
    }
    let freshness = 0;
    for (const p of facts.perishables) {
        const past = day.age - p.shelf;
        // Past its shelf life is close to ruled out; the last couple of good days cost a little, so perishable meals drift earlier.
        if (past > 0) freshness += 20 + 3 * past;
        else if (past > -2) freshness += 0.5 * (past + 2);
    }
    // A whisker of preference for earlier days, so ties fill the cycle from the front.
    return weights.effort * effort + weights.freshness * freshness + 0.001 * day.age;
}

/** Penalty for two meals close together that are too alike. */
export function varietyCost(
    a: MealFacts,
    dayA: string,
    b: MealFacts,
    dayB: string,
    weights: DayWeights,
): number {
    const gap = Math.abs(daysBetween(dayA, dayB));
    if (gap > 1) return 0;
    let cost = 0;
    if (a.recipeId === b.recipeId) cost += 2;
    if ([...a.proteins].some((p) => b.proteins.has(p))) cost += 1;
    return weights.variety * cost * (gap === 0 ? 2 : 1);
}

/** Minimum-cost assignment of rows to columns (rows <= columns), O(n²m). Returns the column for each row. */
export function hungarian(cost: number[][]): number[] {
    const n = cost.length;
    const m = cost[0]?.length ?? 0;
    const u = new Array<number>(n + 1).fill(0);
    const v = new Array<number>(m + 1).fill(0);
    const p = new Array<number>(m + 1).fill(0);
    const way = new Array<number>(m + 1).fill(0);
    for (let i = 1; i <= n; i++) {
        p[0] = i;
        let j0 = 0;
        const minv = new Array<number>(m + 1).fill(Infinity);
        const used = new Array<boolean>(m + 1).fill(false);
        do {
            used[j0] = true;
            const i0 = p[j0];
            let delta = Infinity;
            let j1 = 0;
            for (let j = 1; j <= m; j++) {
                if (used[j]) continue;
                const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
                if (cur < minv[j]) {
                    minv[j] = cur;
                    way[j] = j0;
                }
                if (minv[j] < delta) {
                    delta = minv[j];
                    j1 = j;
                }
            }
            for (let j = 0; j <= m; j++) {
                if (used[j]) {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else minv[j] -= delta;
            }
            j0 = j1;
        } while (p[j0] !== 0);
        do {
            const j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
        } while (j0);
    }
    const result = new Array<number>(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) result[p[j] - 1] = j - 1;
    return result;
}

/** Days a meal could be recommended for: cookable, today or later, with no meal or leftovers on them yet. */
export function freeDays(days: CycleDay[], meals: Meal[], now: string): CycleDay[] {
    const taken = takenDates(meals);
    return days.filter((d) => d.budget != null && d.date >= now && !taken.has(d.date));
}

interface RecommendInput {
    meals: Meal[];
    days: CycleDay[];
    now: string;
    recipesById: RecipesById;
    registry: Registry;
    weights: DayWeights;
}

/**
 * Best days for the cycle's meals that aren't on a day yet, given the ones that are.
 * Null means no free day is left for that meal. Takeout isn't scheduled: we pick its night
 * ourselves.
 */
export function recommend({
    meals,
    days,
    now,
    recipesById,
    registry,
    weights,
}: RecommendInput): Record<string, string | null> {
    const facts = new Map(meals.map((m) => [m.id, mealFacts(m, recipesById, registry)]));
    const factsOf = (m: Meal) => facts.get(m.id)!;
    const placed = meals.filter((m) => m.date);
    // Stable order, so the same inputs always give the same answer.
    const open = meals
        .filter((m) => !m.date && !m.takeout)
        .sort((a, b) => factsOf(a).name.localeCompare(factsOf(b).name) || a.id.localeCompare(b.id));
    if (!open.length) return {};
    const free = freeDays(days, meals, now);
    const byDate = new Map(days.map((d) => [d.date, d]));

    // Each free day, then one "no day" column per meal.
    const matrix = open.map((m) => [
        ...free.map((d) => placementCost(factsOf(m), d, weights)),
        ...open.map(() => NO_DAY),
    ]);
    const assigned = hungarian(matrix).map((col) => (col < free.length ? free[col].date : null));

    // Variety depends on pairs of meals, so improve the assignment by swapping.
    const cost = (dates: (string | null)[]) => {
        let total = 0;
        const all: [Meal, string | null][] = [
            ...placed.map((m): [Meal, string | null] => [m, m.date]),
            ...open.map((m, i): [Meal, string | null] => [m, dates[i]]),
        ];
        open.forEach(
            (m, i) =>
                (total += dates[i]
                    ? placementCost(factsOf(m), byDate.get(dates[i]!)!, weights)
                    : NO_DAY),
        );
        for (let i = 0; i < all.length; i++)
            for (let j = i + 1; j < all.length; j++) {
                const [a, da] = all[i];
                const [b, db] = all[j];
                if (da && db && (open.includes(a) || open.includes(b)))
                    total += varietyCost(factsOf(a), da, factsOf(b), db, weights);
            }
        return total;
    };
    let best = assigned;
    let bestCost = cost(best);
    for (let round = 0; round < 50; round++) {
        let improved = false;
        const unused = free.map((d) => d.date).filter((d) => !best.includes(d));
        for (let i = 0; i < open.length; i++) {
            // Swap with another meal, or move to an unused free day.
            const options: (['swap', number] | ['move', string])[] = [
                ...open.map((_, j): ['swap', number] => ['swap', j]).filter(([, j]) => j > i),
                ...unused.map((d): ['move', string] => ['move', d]),
            ];
            for (const option of options) {
                const next = [...best];
                if (option[0] === 'swap') [next[i], next[option[1]]] = [next[option[1]], next[i]];
                else next[i] = option[1];
                const c = cost(next);
                if (c < bestCost - 1e-9) {
                    best = next;
                    bestCost = c;
                    improved = true;
                }
            }
        }
        if (!improved) break;
    }
    return Object.fromEntries(open.map((m, i) => [m.id, best[i]]));
}

// A saved recommendation records what it was based on, so it's reused until something other
// than following it changes: settings, a meal's recipe, sides or effort, meals added or
// removed, or a meal placed somewhere else. Only the weights that affect which day a meal
// goes on count (cost and recency rank meal suggestions instead), and each day's effort
// allowed (null: no cooking).
const settingsKey = (
    days: CycleDay[],
    { weights: { effort, freshness, variety } }: { weights: DayWeights },
) => JSON.stringify([days.map((d) => d.budget), effort, freshness, variety]);
const mealKey = (m: Meal, recipesById: RecipesById) =>
    m.takeout
        ? '"takeout"'
        : JSON.stringify([
              m.recipeId,
              (m.sides ?? []).map((s) => s.recipeId),
              mealEffort(m, recipesById),
          ]);

export interface ScheduleContext {
    meals: Meal[];
    days: CycleDay[];
    now: string;
    recipesById: RecipesById;
    registry: Registry;
    settings: { weights: DayWeights };
}

export function buildRecommendation({
    meals,
    days,
    now,
    recipesById,
    registry,
    settings,
}: ScheduleContext): Recommendation {
    return {
        settings: settingsKey(days, settings),
        meals: Object.fromEntries(meals.map((m) => [m.id, mealKey(m, recipesById)])),
        placed: Object.fromEntries(meals.filter((m) => m.date).map((m) => [m.id, m.date!])),
        days: recommend({ meals, days, now, recipesById, registry, weights: settings.weights }),
    };
}

export function recommendationStillFits(
    rec: Recommendation | null | undefined,
    { meals, days, now, recipesById, settings }: Omit<ScheduleContext, 'registry'>,
): boolean {
    if (!rec || rec.settings !== settingsKey(days, settings)) return false;
    const byId = new Map(meals.map((m) => [m.id, m]));
    if (
        Object.keys(rec.meals).length !== byId.size ||
        ![...byId].every(([id, m]) => rec.meals[id] === mealKey(m, recipesById))
    )
        return false;
    const free = new Set(freeDays(days, meals, now).map((d) => d.date));
    const used = new Set(Object.values(rec.days).filter(Boolean));
    for (const m of meals) {
        if (m.id in rec.placed) {
            // Already on a day when this was worked out: must still be there.
            if (m.date !== rec.placed[m.id]) return false;
        } else if (m.takeout && !m.date) continue;
        else if (!(m.id in rec.days)) return false;
        else if (m.date) {
            // Placed since: fine only if it went where recommended.
            if (m.date !== rec.days[m.id]) return false;
        } else if (
            rec.days[m.id] ? !free.has(rec.days[m.id]!) : [...free].some((d) => !used.has(d))
        )
            return false;
    }
    return true;
}

export interface CycleWarnings {
    /** Freshness and leftover warnings, on the meal. */
    byMeal: Record<string, string[]>;
    /** Thaw reminders, on the day before the meal. */
    thaw: Record<string, string[]>;
}

/** Problems with meals already on a day. */
export function cycleWarnings({
    meals,
    days,
    recipesById,
    registry,
}: Omit<ScheduleContext, 'now' | 'settings'>): CycleWarnings {
    const byDate = new Map(days.map((d) => [d.date, d]));
    const byMeal: Record<string, string[]> = {};
    const thaw: Record<string, string[]> = {};
    for (const m of meals) {
        const day = m.date ? byDate.get(m.date) : undefined;
        if (!day || !m.date) continue;
        const facts = mealFacts(m, recipesById, registry);
        const stale = facts.perishables.filter((p) => day.age > p.shelf);
        const notes = stale.map(
            (p) => `${capitalize(p.name)}: ${day.age} days old, keeps ${p.shelf}`,
        );
        const leftovers = m.leftovers ?? [];
        if (leftovers.length) {
            const made = mealServings(m, recipesById[m.recipeId ?? ''])?.leftovers ?? 0;
            if (leftovers.length > made)
                notes.push(`Leftovers: ${leftovers.length} nights planned, makes ${made}`);
            const old = leftovers.filter((d) => daysBetween(m.date!, d) > LEFTOVER_DAYS);
            if (old.length)
                notes.push(
                    `Leftovers on ${old.map(formatDay).join(', ')}: over ${LEFTOVER_DAYS} days old`,
                );
        }
        if (notes.length) byMeal[m.id] = notes;
        const frozen = facts.thaws.filter((t) => day.age > t.shelf);
        if (frozen.length) {
            const before = addDays(m.date, -1);
            (thaw[before] ??= []).push(
                `Thaw ${frozen.map((t) => t.name).join(', ')} for ${facts.name}`,
            );
        }
    }
    return { byMeal, thaw };
}

/**
 * Days for the leftover nights not on a day yet. Each goes on the earliest day within
 * LEFTOVER_DAYS after cooking that's today or later and has nothing on it and no meal
 * suggested (`suggested`: dates the scheduler picked for meals), no-cook days first, since
 * those are what leftovers are for.
 */
export function suggestLeftovers({
    meals,
    days,
    now,
    recipesById,
    suggested = [],
}: {
    meals: Meal[];
    days: CycleDay[];
    now: string;
    recipesById: RecipesById;
    suggested?: string[];
}): Record<string, string[]> {
    const taken = new Set([...takenDates(meals), ...suggested]);
    const out: Record<string, string[]> = {};
    const placed = meals.filter((m) => m.date).sort((a, b) => a.date!.localeCompare(b.date!));
    for (const m of placed) {
        let left = leftoversToPlace(m, recipesById[m.recipeId ?? '']);
        const options = days
            .filter(
                (d) =>
                    d.date > m.date! &&
                    d.date >= now &&
                    daysBetween(m.date!, d.date) <= LEFTOVER_DAYS &&
                    !taken.has(d.date),
            )
            .sort((a, b) => Number(a.cook) - Number(b.cook) || a.date.localeCompare(b.date));
        for (const d of options) {
            if (left <= 0) break;
            (out[m.id] ??= []).push(d.date);
            taken.add(d.date);
            left--;
        }
    }
    return out;
}
