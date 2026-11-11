import { Component, computed, inject, input } from '@angular/core';
import { FoodStore } from '../data/store';
import { ActiveIngredient, Recipe } from '../lib/model';
import { normalizeUnit, parseQuantity } from '../lib/quantity';
import { activeIngredients, withNames } from '../lib/recipe';
import {
    StepLine,
    TextAmount,
    edgesFor,
    formatAmount,
    splitAmounts,
    stepIngredientsOf,
    stepLines,
} from '../lib/steps';
import { UnitGraph, showUnitFor } from '../lib/units';
import { Amount } from '../ui/amount';

interface IngredientView {
    line: ActiveIngredient;
    /** The scaled amount, or null when it isn't a number and reads as written. */
    qty: number | null;
    unit: string;
    edges: UnitGraph;
    /** The ingredient's show-in unit for this amount, if any. */
    showIn: string | null;
}

interface StepView {
    parts: (string | TextAmount)[];
    uses: (StepLine & { edges: UnitGraph; restText: string })[];
}

/** One recipe's ingredients and steps at a scale. Used for a main and again for each paired side. */
@Component({
    selector: 'food-recipe-body',
    imports: [Amount],
    templateUrl: './recipe-body.html',
    styleUrl: './recipe-body.scss',
})
export class RecipeBody {
    private readonly store = inject(FoodStore);

    readonly recipe = input.required<Recipe>();
    readonly scale = input(1);

    private readonly lines = computed(() =>
        activeIngredients(withNames(this.recipe(), this.store.registry())),
    );
    protected readonly plainEdges = computed(() =>
        edgesFor({ ingredientId: null }, this.store.registry()),
    );

    /** Ingredients under their group headings, in recipe order. */
    protected readonly groups = computed(() => {
        const registry = this.store.registry();
        const groups: { name: string; items: IngredientView[] }[] = [];
        for (const line of this.lines()) {
            const edges = edgesFor(line, registry);
            const parsed = parseQuantity(line.quantity);
            const qty = parsed == null ? null : parsed * this.scale();
            const unit = normalizeUnit(line.unit);
            const showAs = registry.ingredients[line.ingredientId ?? '']?.showAs;
            const item: IngredientView = {
                line,
                qty,
                unit,
                edges,
                showIn: showUnitFor(qty, unit, showAs, edges),
            };
            const group = groups.find((g) => g.name === line.group);
            if (group) group.items.push(item);
            else groups.push({ name: line.group, items: [item] });
        }
        return groups;
    });

    protected readonly steps = computed((): StepView[] => {
        const registry = this.store.registry();
        const recipe = this.recipe();
        const lines = this.lines();
        const uses = stepLines(stepIngredientsOf(recipe, lines, registry), lines, {
            scale: this.scale(),
            edgesOf: (ing) => edgesFor(ing, registry),
        });
        const byId = new Map(lines.map((l) => [l.id, l]));
        return recipe.steps.map((text, i) => ({
            parts: splitAmounts(text),
            uses: (uses[i] ?? []).map((use) => ({
                ...use,
                edges: edgesFor(byId.get(use.id) ?? { ingredientId: null }, registry),
                restText: use.rest ? formatAmount(use.rest.qty, use.rest.unit) : '',
            })),
        }));
    });

    protected isText(part: string | TextAmount): part is string {
        return typeof part === 'string';
    }
}
