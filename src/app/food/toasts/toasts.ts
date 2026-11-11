import { Component, Injectable, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';

export interface ToastOptions {
    error?: boolean;
    link?: { label: string; to: string };
    undo?: () => void;
}

interface Toast extends ToastOptions {
    id: number;
    text: string;
}

const MAX_SHOWN = 2;
const SHOWN_MS = 6_000;
const ERROR_SHOWN_MS = 10_000;

/** Short messages with an optional link and Undo (HANDOFF.md section 10). */
@Injectable({ providedIn: 'root' })
export class Toasts {
    readonly shown = signal<Toast[]>([]);
    private nextId = 0;

    show(text: string, options: ToastOptions = {}): void {
        const toast: Toast = { id: this.nextId++, text, ...options };
        this.shown.update((list) => [...list, toast].slice(-MAX_SHOWN));
        setTimeout(() => this.dismiss(toast.id), options.error ? ERROR_SHOWN_MS : SHOWN_MS);
    }

    error(text: string): void {
        this.show(text, { error: true });
    }

    dismiss(id: number): void {
        this.shown.update((list) => list.filter((toast) => toast.id !== id));
    }
}

@Component({
    selector: 'food-toasts',
    imports: [MatButtonModule, RouterLink],
    templateUrl: './toasts.html',
    styleUrl: './toasts.scss',
})
export class ToastList {
    protected readonly toasts = inject(Toasts);

    protected undo(toast: Toast): void {
        toast.undo?.();
        this.toasts.dismiss(toast.id);
    }
}
