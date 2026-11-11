import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { FoodAuth } from './auth';

/** Dashboard pages: send signed-out visitors to the sign-in screen, then back. */
export const signedIn: CanActivateFn = async (_route, state) => {
    const auth = inject(FoodAuth);
    const router = inject(Router);
    if (await auth.isSignedIn()) return true;
    return router.createUrlTree(['/food/sign-in'], { queryParams: { next: state.url } });
};

/** Sign-in screen: skip it when already signed in. */
export const signedOut: CanActivateFn = async () => {
    const auth = inject(FoodAuth);
    const router = inject(Router);
    return (await auth.isSignedIn()) ? router.createUrlTree(['/food']) : true;
};
