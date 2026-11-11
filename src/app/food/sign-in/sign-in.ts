import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { ActivatedRoute, Router } from '@angular/router';
import { FoodAuth, SignInStep } from '../auth';

@Component({
    selector: 'food-sign-in',
    imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule],
    templateUrl: './sign-in.html',
    styleUrl: './sign-in.scss',
})
export class SignIn {
    protected readonly auth = inject(FoodAuth);
    private readonly router = inject(Router);
    private readonly route = inject(ActivatedRoute);

    protected email = '';
    protected password = '';
    protected newPassword = '';
    protected readonly step = signal<'sign-in' | 'new-password'>('sign-in');
    protected readonly busy = signal(false);
    protected readonly error = signal('');

    protected submit(): void {
        if (this.step() === 'sign-in') {
            this.run(() => this.auth.signIn(this.email, this.password));
        } else {
            this.run(() => this.auth.setNewPassword(this.newPassword));
        }
    }

    private async run(action: () => Promise<SignInStep>): Promise<void> {
        this.busy.set(true);
        this.error.set('');
        try {
            if ((await action()) === 'new-password') {
                this.step.set('new-password');
            } else {
                // Only follow a return address inside the dashboard.
                const next = this.route.snapshot.queryParamMap.get('next');
                await this.router.navigateByUrl(next?.startsWith('/food') ? next : '/food');
            }
        } catch (e) {
            this.error.set(message(e));
        } finally {
            this.busy.set(false);
        }
    }
}

function message(e: unknown): string {
    const name = e instanceof Error ? e.name : '';
    if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
        return 'Wrong email or password';
    }
    if (name === 'InvalidPasswordException') return 'Use 16 or more characters';
    if (name === 'NetworkError') return 'No connection';
    return e instanceof Error ? e.message : 'Sign-in failed';
}
