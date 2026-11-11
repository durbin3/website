import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Nav } from './nav/nav';
import { pages } from './app.routes';
import { Theme } from './theme';
import { MatButtonModule } from '@angular/material/button';

@Component({
    selector: 'app-root',
    imports: [RouterOutlet, Nav, MatButtonModule],
    templateUrl: './app.html',
    styleUrl: './app.scss',
})
export class App {
    readonly theme = inject(Theme);
    protected readonly title = signal('Eric Durbin - Software Engineer');
    pages = pages;

    // The food dashboard brings its own navigation and uses the full width.
    private readonly router = inject(Router);
    protected readonly inFood = toSignal(
        this.router.events.pipe(
            filter((event) => event instanceof NavigationEnd),
            map(() => this.router.url.startsWith('/food')),
        ),
        { initialValue: location.pathname.startsWith('/food') },
    );

    // controls whether the wip banner is shown
    // I set it to false because I'm satisfied for now with the initial project outlines
    showWIP: boolean = false; // Set to true to show the WIP banner
}
