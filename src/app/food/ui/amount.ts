import { Component, computed, input, signal } from '@angular/core';
import { formatAmount, unitChoices } from '../lib/steps';
import { UnitGraph } from '../lib/units';

/**
 * An amount that can be read in another unit: each click moves to the next unit it converts
 * to sensibly, then back to how it was written. The choice is for this cook only, not saved.
 */
@Component({
    selector: 'food-amount',
    template: `
        @if (choices().length > 1) {
            <button type="button" (click)="next()" title="Show in another unit">
                {{ text() }}
            </button>
        } @else {
            {{ text() }}
        }
    `,
    styles: `
        button {
            padding: 0;
            border: 0;
            background: none;
            color: inherit;
            font: inherit;
            cursor: pointer;
            text-decoration: underline dotted;
            text-underline-offset: 3px;
        }
    `,
})
export class Amount {
    readonly qty = input.required<number>();
    readonly unit = input.required<string>();
    readonly edges = input.required<UnitGraph>();
    /** The unit to start in, when the ingredient has a show-in unit that applies. */
    readonly startIn = input<string | null>(null);

    private readonly clicks = signal(0);

    /** The amount as written (or in its show-in unit), then every other unit it reads well in. */
    protected readonly choices = computed(() => {
        const written = { qty: this.qty(), unit: this.unit() };
        const others = unitChoices(written.qty, written.unit, this.edges());
        const start = others.find((c) => c.unit === this.startIn());
        return start
            ? [start, written, ...others.filter((c) => c !== start)]
            : [written, ...others];
    });

    protected readonly text = computed(() => {
        const list = this.choices();
        const shown = list[this.clicks() % list.length];
        return formatAmount(shown.qty, shown.unit);
    });

    protected next(): void {
        this.clicks.update((n) => n + 1);
    }
}
