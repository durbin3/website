import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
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

    // controls whether the wip banner is shown
    // I set it to false because I'm satisfied for now with the initial project outlines
    showWIP: boolean = false; // Set to true to show the WIP banner
}
