import { Injectable, isDevMode } from '@angular/core';
import { Amplify } from 'aws-amplify';
import { confirmSignIn, getCurrentUser, signIn, signOut } from 'aws-amplify/auth';
import outputs from '../../../amplify_outputs.json';

/** What the sign-in screen has to do next. */
export type SignInStep = 'done' | 'new-password';

/** Cognito sign-in for the two household accounts. Lives only in the lazy /food chunk. */
@Injectable({ providedIn: 'root' })
export class FoodAuth {
    /** False when the build has only the empty stub and no backend to talk to. */
    readonly connected = 'auth' in outputs;
    /**
     * Local mode: a dev build with no backend. There is no sign-in and nothing in AWS to
     * protect; data stays in this browser. Production builds never run in local mode.
     */
    readonly local = isDevMode() && !this.connected;

    constructor() {
        if (this.connected) {
            Amplify.configure(outputs as Parameters<typeof Amplify.configure>[0]);
        }
    }

    async isSignedIn(): Promise<boolean> {
        if (this.local) return true;
        if (!this.connected) return false;
        try {
            await getCurrentUser();
            return true;
        } catch {
            return false;
        }
    }

    async signIn(email: string, password: string): Promise<SignInStep> {
        const { nextStep } = await signIn({ username: email.trim(), password });
        return this.toStep(nextStep.signInStep);
    }

    /** First sign-in of an account created in the console: replace the emailed password. */
    async setNewPassword(password: string): Promise<SignInStep> {
        const { nextStep } = await confirmSignIn({ challengeResponse: password });
        return this.toStep(nextStep.signInStep);
    }

    async signOut(): Promise<void> {
        await signOut();
    }

    private toStep(step: string): SignInStep {
        if (step === 'DONE') return 'done';
        if (step === 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED') return 'new-password';
        // Anything else (a code, a reset) means the user pool is not set up as planned.
        throw new Error(`Unexpected sign-in step: ${step}`);
    }
}
