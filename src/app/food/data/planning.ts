import { Injectable, computed, inject, signal } from '@angular/core';
import { cycleStart, today } from '../lib/dates';
import { FoodStore } from './store';

/** Today, and the cycle being planned. The plan and grocery pages share one cycle. */
@Injectable({ providedIn: 'root' })
export class Planning {
    private readonly store = inject(FoodStore);
    private readonly chosen = signal<string | null>(null);

    /** Today's date. Refreshed when the tab comes back, so a tab left open overnight moves on. */
    readonly now = signal(today());
    /** The cycle containing today. */
    readonly current = computed(() => cycleStart(this.store.settings().cycleStart, this.now()));
    /** The cycle being planned: the one last opened, else the current one. */
    readonly cycle = computed(() => this.chosen() ?? this.current());

    constructor() {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') this.now.set(today());
        });
    }

    /** Plan another cycle. Any date inside it will do. */
    open(date: string | null): void {
        this.chosen.set(date ? cycleStart(this.store.settings().cycleStart, date) : null);
    }
}
