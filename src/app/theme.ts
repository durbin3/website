import { Injectable, signal } from '@angular/core';

type ThemeOption = 'light' | 'dark';

// The choice is remembered per browser. It is a device preference, not account data.
const STORAGE_KEY = 'theme';

@Injectable({
    providedIn: 'root'
})
export class Theme {
    themeSignal = signal<ThemeOption>(storedTheme() ?? 'light');

    constructor() {
        document.body.className = this.getColorTheme();
    }
    setTheme(theme: ThemeOption) {
        this.themeSignal.set(theme);
        document.body.className = this.getColorTheme();
        try {
            localStorage.setItem(STORAGE_KEY, theme);
        } catch {
            // Storage can be blocked (private windows); the toggle still works for this visit.
        }
    }

    getColorTheme() {
        const t = this.themeSignal();
        return t + '-mode';
    }
}

function storedTheme(): ThemeOption | null {
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        return stored === 'light' || stored === 'dark' ? stored : null;
    } catch {
        return null;
    }
}
