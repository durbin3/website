import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FoodActions } from '../data/actions';
import { Planning } from '../data/planning';
import { FoodStore } from '../data/store';
import { formatMonthDay } from '../lib/dates';
import { Category, Recipe } from '../lib/model';
import { formatRating, lastMade, recipeRatings } from '../lib/ratings';
import {
    CATEGORIES,
    categoryOf,
    formatMinutes,
    lineFactsOf,
    recipeIssues,
    totalMinutes,
} from '../lib/recipe';
import { EFFORT_LABELS } from '../lib/settings';
import { Toasts } from '../toasts/toasts';

type SortKey = 'name' | 'rating' | 'effort' | 'time' | 'last';

interface Row {
    recipe: Recipe;
    /** Source site, then "your recipe" or "N changes". */
    sub: string;
    issues: string[];
    rating: number | null;
    ratingTip: string;
    effort: number | null;
    minutes: number | null;
    lastMade: string | null;
    /** Next planned date as text, or "not on a day"; empty when not planned. */
    planned: string;
    /** Everything search looks through, lowercased. */
    haystack: string;
}

const COLUMNS: { key: SortKey; label: string }[] = [
    { key: 'name', label: 'Recipe' },
    { key: 'rating', label: 'Rating' },
    { key: 'effort', label: 'Effort' },
    { key: 'time', label: 'Time' },
    { key: 'last', label: 'Last made' },
];

/** The recipe library. Its filters live in the URL, so they survive opening a recipe and coming back. */
@Component({
    selector: 'food-library',
    imports: [RouterLink, MatTooltipModule],
    templateUrl: './library.html',
    styleUrl: './library.scss',
})
export class Library {
    protected readonly store = inject(FoodStore);
    private readonly planning = inject(Planning);
    private readonly actions = inject(FoodActions);
    private readonly router = inject(Router);
    private readonly toasts = inject(Toasts);
    protected readonly loaded = this.store.need(() => [
        'recipes',
        'ingredients',
        'meals',
        'settings',
    ]);
    protected readonly importing = signal(false);
    private readonly params = toSignal(inject(ActivatedRoute).queryParamMap);

    protected readonly columns = COLUMNS;
    protected readonly effortLabels = EFFORT_LABELS;
    protected readonly formatMinutes = formatMinutes;
    protected readonly formatRating = formatRating;
    protected readonly formatMonthDay = formatMonthDay;

    protected readonly cat = computed(() => (this.params()?.get('cat') ?? 'main') as Category);
    protected readonly q = computed(() => this.params()?.get('q') ?? '');
    protected readonly tags = computed(
        () => this.params()?.get('tags')?.split(',').filter(Boolean) ?? [],
    );
    protected readonly attention = computed(() => this.params()?.get('attention') === '1');
    protected readonly sort = computed(() => (this.params()?.get('sort') ?? 'name') as SortKey);
    protected readonly desc = computed(() => this.params()?.get('dir') === 'desc');
    protected readonly filtering = computed(
        () => !!this.q() || this.tags().length > 0 || this.attention(),
    );

    private readonly all = computed(() => {
        const cooked = this.store.cooked();
        const registry = this.store.registry();
        const now = this.planning.now();
        const meals = this.store.meals();
        return this.store.recipes().map((recipe): Row => {
            const ratings = recipeRatings(cooked, recipe.id);
            const people = Object.entries(ratings.byPerson).map(
                ([p, n]) => `${p} ${formatRating(n)}`,
            );
            const { uses, isHandMade, changeCount } = lineFactsOf(recipe);
            const names = uses.map((id) => registry.ingredients[id]?.name ?? '');
            const upcoming = meals.filter(
                (m) =>
                    m.recipeId === recipe.id &&
                    !m.cookedOn &&
                    !m.skipped &&
                    (!m.date || m.date >= now),
            );
            const dates = upcoming.flatMap((m) => (m.date ? [m.date] : [])).sort();
            const next = dates[0]
                ? formatMonthDay(dates[0])
                : upcoming.length
                  ? 'not on a day'
                  : '';
            return {
                recipe,
                sub: [
                    host(recipe.source),
                    isHandMade ? 'your recipe' : changeCount ? `${changeCount} changes` : '',
                ]
                    .filter(Boolean)
                    .join(' · '),
                issues: recipeIssues(recipe),
                rating: ratings.average,
                ratingTip: people.length
                    ? `${people.join(' · ')} (rated ${ratings.times} times)`
                    : '',
                effort: recipe.effort ?? null,
                minutes: totalMinutes(recipe),
                lastMade: lastMade(cooked, recipe.id, now),
                planned: next && upcoming.length > 1 ? `${next} +${upcoming.length - 1}` : next,
                haystack: [recipe.name, ...names, ...(recipe.tags ?? []), recipe.notes ?? '']
                    .join('\n')
                    .toLowerCase(),
            };
        });
    });

    /** Subtabs, each with its count. Only kinds that have recipes, plus Mains and the open one. */
    protected readonly categories = computed(() => {
        const counts = new Map<Category, number>();
        for (const row of this.all())
            counts.set(categoryOf(row.recipe), (counts.get(categoryOf(row.recipe)) ?? 0) + 1);
        return CATEGORIES.map(([key, label]) => ({
            key,
            label,
            count: counts.get(key) ?? 0,
        })).filter((c) => c.count || c.key === 'main' || c.key === this.cat());
    });

    private readonly inCategory = computed(() =>
        this.all().filter((row) => categoryOf(row.recipe) === this.cat()),
    );
    protected readonly allTags = computed(() =>
        [...new Set(this.inCategory().flatMap((row) => row.recipe.tags ?? []))].sort(),
    );
    protected readonly attentionCount = computed(
        () => this.inCategory().filter((row) => row.issues.length).length,
    );
    protected readonly total = computed(() => this.inCategory().length);

    protected readonly rows = computed(() => {
        const words = this.q().toLowerCase().split(/\s+/).filter(Boolean);
        const tags = this.tags();
        const rows = this.inCategory().filter(
            (row) =>
                words.every((w) => row.haystack.includes(w)) &&
                tags.every((t) => (row.recipe.tags ?? []).includes(t)) &&
                (!this.attention() || row.issues.length > 0),
        );
        const value = (row: Row): string | number | null =>
            ({
                name: row.recipe.name,
                rating: row.rating,
                effort: row.effort,
                time: row.minutes,
                last: row.lastMade,
            })[this.sort()];
        const dir = this.desc() ? -1 : 1;
        return rows.sort((a, b) => {
            const [x, y] = [value(a), value(b)];
            // Unrated, unset and never-made sort last either way; ties go by name.
            if (x == null || y == null)
                return x == null && y == null
                    ? a.recipe.name.localeCompare(b.recipe.name)
                    : x == null
                      ? 1
                      : -1;
            const order = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number);
            return order * dir || a.recipe.name.localeCompare(b.recipe.name);
        });
    });

    protected setQuery(params: Record<string, string | null>): void {
        void this.router.navigate([], {
            queryParams: params,
            queryParamsHandling: 'merge',
            replaceUrl: true,
        });
    }

    protected toggleTag(tag: string): void {
        const tags = this.tags().includes(tag)
            ? this.tags().filter((t) => t !== tag)
            : [...this.tags(), tag];
        this.setQuery({ tags: tags.join(',') || null });
    }

    /** Sort by a column; the same column again reverses it. */
    protected sortBy(key: SortKey): void {
        const flip = this.sort() === key && !this.desc();
        this.setQuery({ sort: key === 'name' ? null : key, dir: flip ? 'desc' : null });
    }

    protected clear(): void {
        this.setQuery({ q: null, tags: null, attention: null });
    }

    protected add(recipe: Recipe): void {
        this.actions.addMeal(recipe);
    }

    /** Fill an empty database from the file that `npm run food:convert` writes. */
    protected async loadDataFile(file: File | undefined): Promise<void> {
        if (!file) return;
        this.importing.set(true);
        try {
            await this.store.importRows(JSON.parse(await file.text()));
        } catch (error) {
            this.toasts.error(error instanceof Error ? error.message : 'Couldn’t load the file');
        }
        this.importing.set(false);
    }
}

/** "allrecipes.com" from a source link; empty for none or anything unreadable. */
function host(source: string | undefined): string {
    try {
        return source ? new URL(source).hostname.replace(/^www\./, '') : '';
    } catch {
        return '';
    }
}
