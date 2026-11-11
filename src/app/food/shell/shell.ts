import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Theme } from '../../theme';
import { FoodAuth } from '../auth';
import { FoodStore } from '../data/store';
import { foodPages } from '../food.routes';
import { ToastList, Toasts } from '../toasts/toasts';
import { UiStyles } from '../ui/ui-styles';

/** How many pages get their own slot in the phone tab bar; the rest sit under More. */
const PHONE_TABS = 4;

@Component({
    selector: 'food-shell',
    imports: [
        RouterOutlet,
        RouterLink,
        MatButtonModule,
        MatMenuModule,
        MatTooltipModule,
        ToastList,
        UiStyles,
    ],
    templateUrl: './shell.html',
    styleUrl: './shell.scss',
})
export class FoodShell {
    private readonly auth = inject(FoodAuth);
    private readonly router = inject(Router);
    private readonly toasts = inject(Toasts);
    private readonly theme = inject(Theme);
    protected readonly store = inject(FoodStore);

    protected readonly local = this.auth.local;
    protected readonly pages = foodPages;
    protected readonly tabs = foodPages.slice(0, PHONE_TABS);
    protected readonly more = foodPages.slice(PHONE_TABS);
    protected readonly dark = computed(() => this.theme.themeSignal() === 'dark');

    private readonly url = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map(() => this.router.url),
        ),
        { initialValue: this.router.url },
    );
    /** The More tab reads as current while one of its pages is open. */
    protected readonly moreActive = computed(() =>
        this.more.some((page) => this.url().startsWith(`/food/${page.path}`)),
    );

    constructor() {
        void this.store.load().then(() => {
            if (this.store.loadError()) this.toasts.error(this.store.loadError());
        });
    }

    /** Recipe pages keep the Recipes tab lit; every other tab matches its own path. */
    protected isActive(path: string): boolean {
        const url = this.url().split(/[?#]/)[0];
        if (path) return url === `/food/${path}` || url.startsWith(`/food/${path}/`);
        return url === '/food' || url.startsWith('/food/recipe') || url === '/food/new';
    }

    protected toggleTheme(): void {
        this.theme.setTheme(this.dark() ? 'light' : 'dark');
    }

    protected async signOut(): Promise<void> {
        try {
            await this.auth.signOut();
            await this.router.navigateByUrl('/food/sign-in');
        } catch {
            this.toasts.error("Couldn't sign out");
        }
    }
}
