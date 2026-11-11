import { Component, ViewEncapsulation } from '@angular/core';

/**
 * Carries the shared screen styles (chips, buttons, fields). It renders nothing; the shell
 * includes it once, and its unscoped styles apply to every screen inside the shell.
 */
@Component({
    selector: 'food-ui-styles',
    template: '',
    styleUrl: './ui-styles.scss',
    encapsulation: ViewEncapsulation.None,
})
export class UiStyles {}
