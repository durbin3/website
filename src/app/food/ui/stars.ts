import { Component, input, output } from '@angular/core';

/** Five stars for one person's score. Clicking the current score clears it. */
@Component({
    selector: 'food-stars',
    template: `
        @for (n of [1, 2, 3, 4, 5]; track n) {
            <button
                type="button"
                [class.on]="n <= (score() ?? 0)"
                [attr.aria-label]="n + ' of 5'"
                [attr.aria-pressed]="n === score()"
                (click)="pick.emit(n)"
            >
                ★
            </button>
        }
    `,
    styles: `
        :host {
            display: inline-flex;
        }
        button {
            padding: 4px;
            border: 0;
            background: none;
            font-size: 22px;
            line-height: 1;
            cursor: pointer;
            color: var(--food-border);
        }
        button.on {
            color: var(--food-accent);
        }
    `,
})
export class Stars {
    readonly score = input<number | null | undefined>(null);
    readonly pick = output<number>();
}
