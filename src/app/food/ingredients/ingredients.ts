import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FoodStore, edit, put, remove } from '../data/store';
import { STORE_SECTIONS } from '../lib/ingredients';
import { mergeIngredient, repointIngredients } from '../lib/link';
import { aliasProblem, likelyDuplicates, matchIngredient, namesOf } from '../lib/match';
import { Conversion, IngredientInfo, Recipe, ShowAsRule } from '../lib/model';
import { normalizeUnit, parseQuantity } from '../lib/quantity';
import { BUILTIN_CONVERSIONS, unitGroupCount } from '../lib/units';
import { Toasts } from '../toasts/toasts';

type Filter =
    | 'all'
    | 'no-section'
    | 'staples'
    | 'hidden'
    | 'convert'
    | 'duplicates'
    | 'unregistered'
    | 'unused';

interface Entry {
    id: string;
    info: IngredientInfo;
    /** Used by a recipe but missing from the registry. */
    unregistered: boolean;
    /** Units recipes use it in. */
    units: string[];
    recipes: number;
    unused: boolean;
    /** Recipes use it in units that don't convert to each other. */
    needsConversion: boolean;
    /** Ids of entries that look like the same ingredient. */
    duplicates: string[];
}

/** An entry without empty optional fields, which are left out rather than stored. */
function tidy(info: IngredientInfo): IngredientInfo {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(info)) {
        if (v == null || v === false || v === '' || (Array.isArray(v) && !v.length)) continue;
        out[k] = v;
    }
    return out as unknown as IngredientInfo;
}

/** The ingredient registry: a list, and the selected ingredient's settings beside it. */
@Component({
    selector: 'food-ingredients',
    imports: [RouterLink],
    templateUrl: './ingredients.html',
    styleUrl: './ingredients.scss',
})
export class Ingredients {
    protected readonly store = inject(FoodStore);
    private readonly toasts = inject(Toasts);
    private readonly router = inject(Router);

    /** From the route: /food/ingredients/:id */
    readonly id = input<string>();

    /** Every recipe's amounts, for which units each ingredient is used in. */
    protected readonly loaded = this.store.need(() => ['ingredients', 'amounts']);
    protected readonly sections = STORE_SECTIONS;
    protected readonly query = signal('');
    protected readonly filter = signal<Filter>('all');
    protected readonly problem = signal('');

    protected readonly entries = computed(() => {
        const registry = this.store.registry();
        const units = new Map<string, Set<string>>();
        const recipes = new Map<string, Set<string>>();
        for (const recipe of this.store.recipes()) {
            for (const ing of recipe.ingredients) {
                const line = ing.modified ?? ing.original;
                if (!line?.ingredientId) continue;
                if (!recipes.has(line.ingredientId)) recipes.set(line.ingredientId, new Set());
                recipes.get(line.ingredientId)!.add(recipe.id);
                if (parseQuantity(line.quantity) == null) continue;
                if (!units.has(line.ingredientId)) units.set(line.ingredientId, new Set());
                units.get(line.ingredientId)!.add(normalizeUnit(line.unit));
            }
        }
        const stocked = new Set(this.store.stock().map((s) => s.ingredientId));
        const registered = Object.entries(registry.ingredients).map(([id, info]) => ({ id, info }));
        const pairs = likelyDuplicates(registered);
        const ids = new Set([...Object.keys(registry.ingredients), ...recipes.keys()]);
        return [...ids]
            .map((id): Entry => {
                const info = registry.ingredients[id];
                const used = [...(units.get(id) ?? [])];
                return {
                    id,
                    info: info ?? { name: id },
                    unregistered: !info,
                    units: used,
                    recipes: recipes.get(id)?.size ?? 0,
                    unused: !recipes.has(id) && !stocked.has(id),
                    needsConversion:
                        unitGroupCount(used, [
                            ...BUILTIN_CONVERSIONS,
                            ...(info?.conversions ?? []),
                        ]) > 1,
                    duplicates: pairs.flatMap(([a, b]) =>
                        a.id === id ? [b.id] : b.id === id ? [a.id] : [],
                    ),
                };
            })
            .sort((a, b) => a.info.name.localeCompare(b.info.name));
    });

    private readonly tests: Record<Filter, (e: Entry) => boolean> = {
        all: () => true,
        'no-section': (e) => !e.info.section && !e.unregistered,
        staples: (e) => !!e.info.staple,
        hidden: (e) => !!e.info.notListed,
        convert: (e) => e.needsConversion,
        duplicates: (e) => e.duplicates.length > 0,
        unregistered: (e) => e.unregistered,
        unused: (e) => e.unused,
    };

    /** Filter chips with counts; the ones needing attention are caution-colored. Empty ones are left out. */
    protected readonly filters = computed(() => {
        const labels: [Filter, string, boolean][] = [
            ['all', 'All', false],
            ['no-section', 'No section', false],
            ['staples', 'Staples', false],
            ['hidden', 'Hidden', false],
            ['convert', 'Needs conversion', true],
            ['duplicates', 'Possible duplicates', true],
            ['unregistered', 'Not registered', true],
            ['unused', 'Unused', false],
        ];
        return labels
            .map(([key, label, warn]) => ({
                key,
                label,
                warn,
                count: this.entries().filter(this.tests[key]).length,
            }))
            .filter((f) => f.count || f.key === 'all');
    });

    protected readonly shown = computed(() => {
        const q = this.query().trim().toLowerCase();
        return this.entries().filter(
            (e) =>
                this.tests[this.filter()](e) &&
                (!q ||
                    e.id.includes(q) ||
                    namesOf(e.info).some((n) => n.toLowerCase().includes(q))),
        );
    });

    protected readonly selected = computed(
        () => this.entries().find((e) => e.id === this.id()) ?? null,
    );
    protected readonly lookAlikes = computed(() =>
        (this.selected()?.duplicates ?? [])
            .map((id) => this.entries().find((e) => e.id === id)!)
            .filter(Boolean),
    );
    protected readonly others = computed(() =>
        this.entries().filter((e) => e.id !== this.id() && !e.unregistered),
    );

    protected nameOf(id: string): string {
        return this.store.registry().ingredients[id]?.name ?? id;
    }

    protected attention(e: Entry): boolean {
        return e.needsConversion || e.duplicates.length > 0 || e.unregistered;
    }

    // --- Changes: each saves on its own ------------------------------------------------------

    private update(id: string, change: (info: IngredientInfo) => IngredientInfo): void {
        this.problem.set('');
        void this.store.change(
            edit<IngredientInfo>('ingredient', id, (info) => tidy(change(info ?? { name: id }))),
        );
    }

    protected set(e: Entry, change: Partial<IngredientInfo>): void {
        this.update(e.id, (info) => ({ ...info, ...change }));
    }

    /** Renaming changes only the display name; the old name stays as another name it goes by. */
    protected rename(e: Entry, name: string): void {
        const next = name.trim();
        if (!next || next === e.info.name) return;
        const clash = matchIngredient(next, this.store.registry());
        if (clash && clash.id !== e.id && clash.how !== 'normalized') {
            return this.problem.set(`“${this.nameOf(clash.id)}” exists: merge instead`);
        }
        this.update(e.id, (info) => ({
            ...info,
            name: next,
            aliases: [...new Set([...(info.aliases ?? []), info.name.toLowerCase()])].filter(
                (a) => a.toLowerCase() !== next.toLowerCase(),
            ),
        }));
    }

    protected setPurchase(e: Entry, qty: string, unit: string): void {
        const purchase = unit.trim()
            ? { ...(qty.trim() ? { qty: qty.trim() } : {}), unit: unit.trim() }
            : undefined;
        this.set(e, { purchase });
    }

    protected setShelf(e: Entry, days: string): void {
        const n = Math.round(Number(days));
        // Freezing only means something with a shelf life.
        this.update(e.id, (info) => ({
            ...info,
            shelfLifeDays: n > 0 ? n : undefined,
            thaw: n > 0 ? info.thaw : undefined,
        }));
    }

    protected addAlias(e: Entry, input: HTMLInputElement): void {
        const why = aliasProblem(input.value, e.id, this.store.registry());
        if (why) return this.problem.set(why);
        this.update(e.id, (info) => ({
            ...info,
            aliases: [...(info.aliases ?? []), input.value.trim().toLowerCase()],
        }));
        input.value = '';
    }

    protected removeAlias(e: Entry, alias: string): void {
        this.update(e.id, (info) => ({
            ...info,
            aliases: (info.aliases ?? []).filter((a) => a !== alias),
        }));
    }

    /** A conversion saves once both amounts are numbers and the units differ. */
    protected setConversion(e: Entry, index: number, change: Partial<Conversion>): void {
        const list = [...(e.info.conversions ?? [])];
        const next = { ...list[index], ...change };
        if (parseQuantity(next.qty) == null || parseQuantity(next.equals) == null)
            return this.problem.set('Amounts must be numbers');
        if (normalizeUnit(next.unit) === normalizeUnit(next.toUnit))
            return this.problem.set('The two units must differ');
        list[index] = next;
        this.set(e, { conversions: list });
    }

    /** A new row starts from the units the recipes use, which is what usually needs relating. */
    protected addConversion(e: Entry): void {
        const [unit = '', toUnit = 'lb'] = e.units;
        this.set(e, {
            conversions: [
                ...(e.info.conversions ?? []),
                { qty: '1', unit, equals: '1', toUnit: toUnit === unit ? 'lb' : toUnit },
            ],
        });
    }

    protected removeConversion(e: Entry, index: number): void {
        this.set(e, { conversions: (e.info.conversions ?? []).filter((_, i) => i !== index) });
    }

    protected setShowAs(
        e: Entry,
        index: number,
        unit: string,
        fromQty: string,
        fromUnit: string,
    ): void {
        const list = [...(e.info.showAs ?? [])];
        const rule: ShowAsRule = { unit: unit.trim() };
        if (fromQty.trim())
            rule.from = {
                qty: fromQty.trim(),
                ...(fromUnit.trim() ? { unit: fromUnit.trim() } : {}),
            };
        list[index] = rule;
        this.set(e, { showAs: list.filter((r) => r.unit) });
    }

    protected addShowAs(e: Entry): void {
        this.set(e, { showAs: [...(e.info.showAs ?? []), { unit: e.units[0] || 'cup' }] });
    }

    /** Confirm two look-alikes are different things, on both sides, so the pair stops being flagged. */
    protected separate(a: Entry, b: Entry): void {
        const mark = (id: string, other: string) =>
            edit<IngredientInfo>(
                'ingredient',
                id,
                (info) =>
                    info &&
                    tidy({
                        ...info,
                        separateFrom: [...new Set([...(info.separateFrom ?? []), other])].sort(),
                    }),
            );
        void this.store.change(mark(a.id, b.id), mark(b.id, a.id));
    }

    protected unseparate(a: Entry, otherId: string): void {
        const unmark = (id: string, other: string) =>
            edit<IngredientInfo>(
                'ingredient',
                id,
                (info) =>
                    info &&
                    tidy({
                        ...info,
                        separateFrom: (info.separateFrom ?? []).filter((x) => x !== other),
                    }),
            );
        void this.store.change(unmark(a.id, otherId), unmark(otherId, a.id));
    }

    /** Merge `from` into `into`: every recipe and what is on hand follow, in one save, with Undo. */
    protected merge(from: Entry, intoId: string): void {
        const into = this.entries().find((e) => e.id === intoId);
        if (!into || into.unregistered || from.unregistered)
            return this.problem.set('Pick an ingredient to merge into');
        if (!confirm(`Merge “${from.info.name}” into “${into.info.name}”?`)) return;
        const merged = mergeIngredient(
            from.id,
            into.id,
            this.store.registry(),
            this.store.recipes(),
        );
        const { undo } = this.store.undoable(
            remove('ingredient', from.id),
            ...Object.entries(merged.ingredients).map(([id, info]) => put('ingredient', id, info)),
            ...merged.recipeIds.map((id) =>
                edit<Recipe>(
                    'recipe',
                    id,
                    (recipe) =>
                        recipe && {
                            ...recipe,
                            ingredients: repointIngredients(recipe.ingredients, from.id, into.id),
                        },
                ),
            ),
        );
        this.toasts.show(`Merged into ${into.info.name}`, { undo });
        void this.router.navigate(['/food/ingredients', into.id]);
    }

    /** Register an id recipes use, so it can be given a section and the rest. */
    protected register(e: Entry): void {
        void this.store.change(put('ingredient', e.id, { name: e.id.replace(/-/g, ' ') }));
    }

    protected delete(e: Entry): void {
        const { undo } = this.store.undoable(remove('ingredient', e.id));
        this.toasts.show(`Deleted ${e.info.name}`, { undo });
        void this.router.navigate(['/food/ingredients']);
    }
}
