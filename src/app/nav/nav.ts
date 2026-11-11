import { Component,inject,Input } from '@angular/core';
import { RouterModule } from '@angular/router';
import { PageInfo } from '../app.routes';
import { MatButtonModule } from '@angular/material/button';
import { Theme } from '../theme';

@Component({
    selector: 'app-nav',
    imports: [RouterModule, MatButtonModule],
    templateUrl: './nav.html',
    styleUrl: './nav.scss',
})
export class Nav {
    @Input() title: string = '';
    @Input() pages!: PageInfo[];

    private readonly theme = inject(Theme);
    // Read from the theme itself: the nav is recreated when leaving the food dashboard,
    // which has its own toggle, so a local copy would go stale.
    get lightMode() {
        return this.theme.themeSignal() === 'light';
    }

    toggleLightMode() {
        this.theme.setTheme(this.lightMode ? 'dark' : 'light');
    }
}
