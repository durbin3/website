import {
    Component,
    HostListener,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { CanDeactivateFn, Router } from '@angular/router';
import { Change, FoodStore, Need, edit, put, remove } from '../data/store';
import { fillKnownConversions, linkRecipe } from '../lib/link';
import { matchIngredient, suggestIngredients } from '../lib/match';
import {
    Category,
    IngredientInfo,
    IngredientLine,
    Meal,
    Recipe,
    RecipeIngredient,
    StepUse,
} from '../lib/model';
import { formatIngredient } from '../lib/quantity';
import { CATEGORIES, newRecipe, sameIngredient, unparsedQuantity, withNames } from '../lib/recipe';
import { EFFORT_LABELS } from '../lib/settings';
import { Toasts } from '../toasts/toasts';

/** An ingredient row being edited: the imported line (if any) beside what it reads now. */
interface Row {
    id: string;
    group: string;
    original: IngredientLine | null;
    quantity: string;
    unit: string;
    item: string;
    note: string;
}

interface Step {
    text: string;
    /** The step's stored ingredient uses, which travel with it when steps move. */
    uses: StepUse[] | null;
}

interface Draft {
    name: string;
    source: string;
    servings: string;
    trueServings: string;
    tags: string;
    category: Category | string;
    effort: string;
    prepMinutes: string;
    cookMinutes: string;
    pairsWith: string[];
    notes: string;
    rows: Row[];
    steps: Step[];
}

const text = (n: number | null | undefined) => (n == null ? '' : String(n));
const number = (s: string) => (s.trim() && Number(s) >= 0 ? Number(s) : null);
const blankRow = (group: string): Row => ({
    id: `custom-${crypto.randomUUID().slice(0, 8)}`,
    group,
    original: null,
    quantity: '',
    unit: '',
    item: '',
    note: '',
});

function toDraft(recipe: Recipe): Draft {
    const stored =
        recipe.stepIngredients?.length === recipe.steps.length ? recipe.stepIngredients : null;
    return {
        name: recipe.name,
        source: recipe.source ?? '',
        servings: text(recipe.servings),
        trueServings: text(recipe.trueServings),
        tags: (recipe.tags ?? []).join(', '),
        category: recipe.category ?? 'main',
        effort: text(recipe.effort),
        prepMinutes: text(recipe.prepMinutes),
        cookMinutes: text(recipe.cookMinutes),
        pairsWith: recipe.pairsWith ?? [],
        notes: recipe.notes ?? '',
        rows: recipe.ingredients.map((ing) => {
            const line = ing.modified ?? ing.original;
            return {
                id: ing.id,
                group: ing.group ?? '',
                original: ing.original,
                quantity: line?.quantity ?? '',
                unit: line?.unit ?? '',
                item: line?.item ?? '',
                note: line?.note ?? '',
            };
        }),
        steps: recipe.steps.map((step, i) => ({ text: step, uses: stored ? stored[i] : null })),
    };
}

/** Leaving with unsaved changes asks first. */
export const unsavedChanges: CanDeactivateFn<RecipeEditor> = (editor) =>
    !editor.dirty() || confirm('Discard unsaved changes?');

/** New and edit. The one screen with an explicit Save, because recipe edits are bigger. */
@Component({
    selector: 'food-recipe-editor',
    templateUrl: './recipe-editor.html',
    styleUrl: './recipe-editor.scss',
})
export class RecipeEditor {
    protected readonly store = inject(FoodStore);
    private readonly router = inject(Router);
    private readonly toasts = inject(Toasts);

    /** From the route: /food/recipe/:id/edit. Absent for /food/new. */
    readonly id = input<string>();

    protected readonly categories = CATEGORIES;
    protected readonly efforts = Object.entries(EFFORT_LABELS).map(([n, label]) => ({ n, label }));
    protected readonly formatIngredient = formatIngredient;

    /** The amounts in every recipe are for working out which unit conversions an ingredient needs. */
    protected readonly loaded = this.store.need(() => [
        'amounts',
        'ingredients',
        'meals',
        'settings',
        ...(this.id() ? [`recipe:${this.id()}` as Need] : []),
    ]);
    /** The stored recipe, only once all of it is loaded: saving from part of it would erase its steps. */
    protected readonly existing = computed(() =>
        this.id() && this.loaded() ? this.store.recipesById()[this.id()!] : undefined,
    );
    protected readonly draft = signal<Draft>(toDraft(newRecipe('', new Set())));
    /** The draft as last saved or loaded, to tell whether anything has changed. */
    private readonly saved = signal(JSON.stringify(this.draft()));
    protected readonly saving = signal(false);
    readonly dirty = computed(() => JSON.stringify(this.draft()) !== this.saved());

    /** Rows under their group headings, in order of first appearance. */
    protected readonly groups = computed(() => {
        const groups: { name: string; rows: Row[] }[] = [];
        for (const row of this.draft().rows) {
            const group = groups.find((g) => g.name === row.group);
            if (group) group.rows.push(row);
            else groups.push({ name: row.group, rows: [row] });
        }
        return groups.length ? groups : [{ name: '', rows: [] }];
    });
    protected readonly hasOriginals = computed(() => this.draft().rows.some((r) => r.original));
    protected readonly sides = computed(() =>
        this.store.recipes().filter((r) => r.category === 'side' && r.id !== this.id()),
    );
    protected readonly knownNames = computed(() =>
        Object.values(this.store.registry().ingredients)
            .map((i) => i.name)
            .sort(),
    );

    constructor() {
        const title = inject(Title);
        // Start from the stored recipe once it is loaded. Later saves by the other person don't
        // replace what is being typed here.
        effect(() => {
            const recipe = this.existing();
            const registry = this.store.registry();
            if (!recipe || untracked(() => this.dirty())) return;
            untracked(() => this.reset(toDraft(withNames(recipe, registry))));
            title.setTitle(`Edit ${recipe.name} · Food Dashboard`);
        });
    }

    private reset(draft: Draft): void {
        this.saved.set(JSON.stringify(draft));
        this.draft.set(draft);
    }

    protected set(change: Partial<Draft>): void {
        this.draft.update((d) => ({ ...d, ...change }));
    }

    // --- Ingredients -----------------------------------------------------------------------

    protected changed(row: Row): boolean {
        return !!row.original && !sameIngredient(row.original, row);
    }

    protected badQuantity = (row: Row) => unparsedQuantity(row.quantity);

    /** What the typed name will link to on save: nothing to say, "= other name", or a new ingredient. */
    protected hint(row: Row): { same?: string; isNew?: boolean; suggestions: string[] } {
        if (!row.item.trim()) return { suggestions: [] };
        const registry = this.store.registry();
        const match = matchIngredient(row.item, registry);
        if (match)
            return {
                same: match.how === 'name' ? undefined : registry.ingredients[match.id].name,
                suggestions: [],
            };
        return {
            isNew: true,
            suggestions: suggestIngredients(row.item, registry).map((s) => s.name),
        };
    }

    protected setRow(row: Row, change: Partial<Row>): void {
        this.set({
            rows: this.draft().rows.map((r) => (r.id === row.id ? { ...r, ...change } : r)),
        });
    }

    /** Back to the imported line. */
    protected undoEdit(row: Row): void {
        const o = row.original!;
        this.setRow(row, { quantity: o.quantity, unit: o.unit, item: o.item ?? '', note: o.note });
    }

    protected removeRow(row: Row): void {
        this.set({ rows: this.draft().rows.filter((r) => r.id !== row.id) });
    }

    protected addRow(group: string): void {
        const rows = [...this.draft().rows];
        const last = rows.map((r) => r.group).lastIndexOf(group);
        rows.splice(last < 0 ? rows.length : last + 1, 0, blankRow(group));
        this.set({ rows });
    }

    protected addGroup(): void {
        const name = prompt('Group name')?.trim();
        if (name) this.set({ rows: [...this.draft().rows, blankRow(name)] });
    }

    /** Renaming a group to an existing group's name merges them. */
    protected renameGroup(from: string, to: string): void {
        this.set({
            rows: this.draft().rows.map((r) => (r.group === from ? { ...r, group: to.trim() } : r)),
        });
    }

    // --- Steps -----------------------------------------------------------------------------

    protected setStep(index: number, value: string): void {
        this.set({
            steps: this.draft().steps.map((s, i) => (i === index ? { ...s, text: value } : s)),
        });
    }

    protected addStep(): void {
        this.set({ steps: [...this.draft().steps, { text: '', uses: null }] });
    }

    protected moveStep(index: number, by: number): void {
        const steps = [...this.draft().steps];
        const to = index + by;
        if (to < 0 || to >= steps.length) return;
        [steps[index], steps[to]] = [steps[to], steps[index]];
        this.set({ steps });
    }

    protected removeStep(index: number): void {
        this.set({ steps: this.draft().steps.filter((_, i) => i !== index) });
    }

    // --- Goes with -------------------------------------------------------------------------

    protected nameOf(id: string): string {
        return this.store.recipesById()[id]?.name ?? id;
    }

    protected togglePair(id: string): void {
        const pairs = this.draft().pairsWith;
        if (id)
            this.set({
                pairsWith: pairs.includes(id) ? pairs.filter((p) => p !== id) : [...pairs, id],
            });
    }

    // --- Saving ----------------------------------------------------------------------------

    @HostListener('window:keydown', ['$event'])
    protected onKey(event: KeyboardEvent): void {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
            event.preventDefault();
            void this.save();
        }
    }

    @HostListener('window:beforeunload', ['$event'])
    protected onUnload(event: BeforeUnloadEvent): void {
        if (this.dirty()) event.preventDefault();
    }

    /** The recipe as it will be stored, before its ingredient names are linked. */
    private build(): Recipe {
        const d = this.draft();
        const base =
            this.existing() ?? newRecipe(d.name, new Set(Object.keys(this.store.recipesById())));
        // Rows never filled in, and blank steps, are dropped.
        const rows = d.rows.filter((r) => r.original || r.item.trim());
        const steps = d.steps.filter((s) => s.text.trim());
        const kept = new Set(rows.map((r) => r.id));
        const ingredients = rows.map((r): RecipeIngredient => {
            const current: IngredientLine = {
                quantity: r.quantity.trim(),
                unit: r.unit.trim(),
                item: r.item.trim(),
                ingredientId: null,
                note: r.note.trim(),
            };
            return {
                id: r.id,
                group: r.group,
                original: r.original,
                modified: r.original && sameIngredient(r.original, current) ? null : current,
            };
        });
        const { stepIngredients: _, trueServings: __, pairsWith: ___, ...rest } = base;
        const trueServings = number(d.trueServings);
        return {
            ...rest,
            name: d.name.trim(),
            source: d.source.trim(),
            servings: number(d.servings),
            ...(trueServings ? { trueServings } : {}),
            category: d.category,
            effort: number(d.effort) || null,
            prepMinutes: number(d.prepMinutes),
            cookMinutes: number(d.cookMinutes),
            tags: [
                ...new Set(
                    d.tags
                        .split(',')
                        .map((t) => t.trim().toLowerCase())
                        .filter(Boolean),
                ),
            ],
            ...(d.category === 'main' && d.pairsWith.length ? { pairsWith: d.pairsWith } : {}),
            ingredients,
            steps: steps.map((s) => s.text.trim()),
            // Stored step uses are kept only when every step has them, minus deleted ingredients.
            ...(steps.length && steps.every((s) => s.uses)
                ? { stepIngredients: steps.map((s) => s.uses!.filter((u) => kept.has(u.id))) }
                : {}),
            notes: d.notes,
        };
    }

    /**
     * Save: link each typed name to an ingredient (creating new ones), fill in standard
     * conversions, and store the recipe and any changed ingredients together.
     */
    protected async save(): Promise<void> {
        if (!this.draft().name.trim()) return this.toasts.error('Name the recipe');
        if (this.saving() || !this.loaded()) return;
        this.saving.set(true);
        const { recipe, registry } = linkRecipe(this.build(), this.store.registry());
        const others = this.store.recipes().filter((r) => r.id !== recipe.id);
        const before = this.store.registry().ingredients;
        const filled = fillKnownConversions(registry, [...others, recipe]);
        const ingredients = { ...registry.ingredients, ...filled };
        const changedIngredients = Object.entries(ingredients).filter(
            ([id, info]) => before[id] !== info,
        );

        const ok = await this.store.change(
            put('recipe', recipe.id, recipe),
            ...changedIngredients.map(([id, info]): Change => {
                // Only the conversions of a known ingredient change here, so leave the rest of it as stored.
                const { conversions } = info;
                return edit<IngredientInfo>('ingredient', id, (now) =>
                    now ? { ...now, conversions } : info,
                );
            }),
        );
        this.saving.set(false);
        if (!ok) return;
        this.reset(this.draft());
        void this.router.navigate(['/food/recipe', recipe.id]);
    }

    protected cancel(): void {
        void this.router.navigate(this.id() ? ['/food/recipe', this.id()] : ['/food']);
    }

    /** Delete the recipe, its meals still on the plan, and its place as a side or pairing. History stays. */
    protected deleteRecipe(): void {
        const recipe = this.existing();
        if (!recipe || !confirm(`Delete “${recipe.name}”?`)) return;
        const meals = this.store.meals();
        const { undo } = this.store.undoable(
            remove('recipe', recipe.id),
            ...meals
                .filter((m) => m.recipeId === recipe.id && !m.cookedOn)
                .map((m) => remove('meal', m.id)),
            ...meals
                .filter((m) => m.sides?.some((s) => s.recipeId === recipe.id))
                .map((m) =>
                    edit<Meal>(
                        'meal',
                        m.id,
                        (now) =>
                            now && {
                                ...now,
                                sides: (now.sides ?? []).filter((s) => s.recipeId !== recipe.id),
                            },
                    ),
                ),
            ...this.store
                .recipes()
                .filter((r) => r.pairsWith?.includes(recipe.id))
                .map((r) =>
                    edit<Recipe>(
                        'recipe',
                        r.id,
                        (now) =>
                            now && {
                                ...now,
                                pairsWith: (now.pairsWith ?? []).filter((p) => p !== recipe.id),
                            },
                    ),
                ),
        );
        this.reset(this.draft());
        this.toasts.show(`Deleted ${recipe.name}`, { undo });
        void this.router.navigate(['/food']);
    }
}
