import { Component } from '@angular/core';

/** Stand-in for a screen that is not built yet. */
@Component({
    selector: 'food-empty-page',
    template: `<p>Nothing here yet</p>`,
    styles: `
        p {
            margin: 48px 0;
            text-align: center;
            color: var(--food-muted);
            font: var(--mat-sys-body-large);
        }
    `,
})
export class EmptyPage {}
