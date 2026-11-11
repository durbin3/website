// Household settings: how the two-week shopping cycle lines up with the calendar, and how
// much effort each weekday can take.
import { Settings, Weekday } from './model';

export const WEEKDAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
export const WEEKDAY_LABELS: Record<Weekday, string> = {
    mon: 'Monday',
    tue: 'Tuesday',
    wed: 'Wednesday',
    thu: 'Thursday',
    fri: 'Friday',
    sat: 'Saturday',
    sun: 'Sunday',
};

export const EFFORT_LABELS: Record<number, string> = {
    1: 'Dump and go',
    2: 'Easy',
    3: 'Some work',
    4: 'Involved',
    5: 'Project',
};

export const DEFAULT_SETTINGS: Settings = {
    // Fixed: exactly these two rate meals, and ratings are keyed by these names.
    people: ['Eric', 'Sarah'],
    cycleStart: '2026-10-19',
    dayEffort: { mon: 3, tue: 3, wed: 3, thu: 3, fri: 3, sat: 4, sun: 4 },
    noCookDays: [],
    // How much each consideration counts. effort, freshness and variety steer which day a
    // meal is suggested for; cost, variety and recency steer which meals are suggested.
    weights: { effort: 1, freshness: 1, variety: 1, cost: 1, recency: 1 },
    // The Google Calendar the plan is copied to; empty = off.
    calendarId: '',
};

/** Fill in anything missing from an older or partial settings item. */
export function normalizeSettings(settings: Partial<Settings> | null | undefined): Settings {
    const s = settings ?? {};
    return {
        ...DEFAULT_SETTINGS,
        ...s,
        dayEffort: { ...DEFAULT_SETTINGS.dayEffort, ...s.dayEffort },
        weights: { ...DEFAULT_SETTINGS.weights, ...s.weights },
        noCookDays: (s.noCookDays ?? []).filter((d) => WEEKDAYS.includes(d)),
    };
}
