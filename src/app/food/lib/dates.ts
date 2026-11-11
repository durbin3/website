// Dates and the two-week shopping cycle. Shopping is every other Sunday; a cycle is the 14
// days from the Monday after it.
import { Meal, Weekday } from './model';

const pad = (n: number) => String(n).padStart(2, '0');

/** A Date as 'YYYY-MM-DD' in local time. */
export const toISODate = (d: Date) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 'YYYY-MM-DD' to a local Date at midnight. */
export const fromISODate = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
};

export const isISODate = (s: unknown): s is string =>
    typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

export const today = () => toISODate(new Date());

export function addDays(iso: string, n: number): string {
    const d = fromISODate(iso);
    d.setDate(d.getDate() + n);
    return toISODate(d);
}

/** The Monday on or before `iso`. */
export function weekStart(iso: string = today()): string {
    return addDays(iso, -((fromISODate(iso).getDay() + 6) % 7));
}

const utc = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
};
/** Whole days from `a` to `b` (negative when `b` is earlier). */
export const daysBetween = (a: string, b: string) => Math.round((utc(b) - utc(a)) / 86400000);

export const CYCLE_DAYS = 14;

/** The Monday starting the 14-day cycle that contains `iso`, given any cycle's first Monday. */
export function cycleStart(anchor: string, iso: string = today()): string {
    const start = weekStart(anchor);
    return addDays(start, Math.floor(daysBetween(start, iso) / CYCLE_DAYS) * CYCLE_DAYS);
}

const format = (iso: string, options: Intl.DateTimeFormatOptions) =>
    fromISODate(iso).toLocaleDateString(undefined, options);

/** 'Mon, Oct 27' */
export const formatDay = (iso: string) =>
    format(iso, { weekday: 'short', month: 'short', day: 'numeric' });
/** 'Oct 26' */
export const formatMonthDay = (iso: string) => format(iso, { month: 'short', day: 'numeric' });
/** 'Mon 26' */
export const formatShortDay = (iso: string) => format(iso, { weekday: 'short', day: 'numeric' });
/** 'Oct 26 – Nov 8' */
export const formatCycle = (start: string) =>
    `${formatMonthDay(start)} – ${formatMonthDay(addDays(start, CYCLE_DAYS - 1))}`;

export const cycleDates = (start: string) =>
    Array.from({ length: CYCLE_DAYS }, (_, i) => addDays(start, i));

const WEEKDAY_KEYS: Weekday[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
/** 'mon'…'sun', as used for the per-weekday settings. */
export const weekdayKey = (iso: string): Weekday => WEEKDAY_KEYS[fromISODate(iso).getDay()];

/**
 * The meal moved to `date` (null: off its day). Its leftover nights move the same number of
 * days with it, keeping only those that land inside `cycle` (the first Monday of the cycle
 * it ends up in); taking it off its day drops them.
 */
export function moveMeal(meal: Meal, date: string | null, cycle: string): Meal {
    const { leftovers, ...rest } = meal;
    if (!date || !meal.date || !leftovers?.length) return { ...rest, date };
    const shift = daysBetween(meal.date, date);
    const end = addDays(cycle, CYCLE_DAYS - 1);
    const moved = leftovers.map((d) => addDays(d, shift)).filter((d) => d > date && d <= end);
    return { ...rest, date, ...(moved.length ? { leftovers: moved } : {}) };
}

export const mealsForCycle = (meals: Meal[], start: string) =>
    meals.filter((m) => m.cycle === start);
