import { Component, computed, inject } from '@angular/core';
import { Planning } from '../data/planning';
import { Change, FoodStore, edit } from '../data/store';
import { CYCLE_DAYS, addDays, cycleStart, formatDay, isISODate } from '../lib/dates';
import { Meal, Settings, Weekday, Weights } from '../lib/model';
import { EFFORT_LABELS, WEEKDAYS, WEEKDAY_LABELS, normalizeSettings } from '../lib/settings';

const WEIGHTS: { key: keyof Weights; label: string; tip: string }[] = [
    {
        key: 'cost',
        label: 'Shared ingredients',
        tip: 'Suggest meals that use what is already being bought',
    },
    { key: 'variety', label: 'Variety', tip: 'Keep the same protein apart' },
    { key: 'recency', label: 'Not made lately', tip: 'Hold back meals made in the last month' },
    { key: 'effort', label: 'Effort fit', tip: 'Match a meal’s effort to its day' },
    { key: 'freshness', label: 'Freshness', tip: 'Put perishable meals early' },
];

/** Household settings. Every change saves on its own. */
@Component({
    selector: 'food-settings',
    templateUrl: './settings.html',
    styleUrl: './settings.scss',
})
export class SettingsPage {
    protected readonly store = inject(FoodStore);
    private readonly planning = inject(Planning);

    protected readonly loaded = this.store.need(() => ['settings', 'meals']);
    protected readonly weekdays = WEEKDAYS;
    protected readonly weekdayLabels = WEEKDAY_LABELS;
    protected readonly efforts = Object.entries(EFFORT_LABELS).map(([n, label]) => ({
        n: +n,
        label,
    }));
    protected readonly weights = WEIGHTS;

    protected readonly settings = this.store.settings;
    /** The Sunday before the current cycle, and the one two weeks on. */
    protected readonly lastTrip = computed(() => addDays(this.planning.current(), -1));
    protected readonly nextTrip = computed(() =>
        formatDay(addDays(this.planning.current(), CYCLE_DAYS - 1)),
    );

    private save(update: (s: Settings) => Settings, ...more: Change[]): void {
        void this.store.change(
            edit<Partial<Settings>>('settings', '', (s) => update(normalizeSettings(s))),
            ...more,
        );
    }

    /**
     * The last shopping trip sets where cycles start: the Monday after it. A dated meal's cycle
     * follows from its date. Meals not on a day are moved here, in the same save.
     */
    protected setLastTrip(date: string): void {
        if (!isISODate(date)) return;
        const anchor = addDays(date, 1);
        const moved = this.store
            .meals()
            .filter((m) => !m.date)
            .map((m) => ({ m, cycle: cycleStart(anchor, m.cycle) }))
            .filter(({ m, cycle }) => cycle !== m.cycle)
            .map(({ m, cycle }) => edit<Meal>('meal', m.id, (now) => now && { ...now, cycle }));
        this.save((s) => ({ ...s, cycleStart: cycleStart(anchor, anchor) }), ...moved);
    }

    protected setCook(day: Weekday, cook: boolean): void {
        this.save((s) => ({
            ...s,
            noCookDays: cook
                ? s.noCookDays.filter((d) => d !== day)
                : [...new Set([...s.noCookDays, day])],
        }));
    }

    protected setEffort(day: Weekday, effort: number): void {
        this.save((s) => ({ ...s, dayEffort: { ...s.dayEffort, [day]: effort } }));
    }

    protected setWeight(key: keyof Weights, value: number): void {
        this.save((s) => ({ ...s, weights: { ...s.weights, [key]: value } }));
    }
}
