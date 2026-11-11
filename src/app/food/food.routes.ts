import { Routes } from '@angular/router';
import { signedIn, signedOut } from './auth.guard';
import { EmptyPage } from './empty-page/empty-page';
import { FoodShell } from './shell/shell';
import { SignIn } from './sign-in/sign-in';

export interface FoodPage {
    path: string;
    label: string;
    /** Short label for the phone tab bar. */
    short: string;
    /** Material Symbols icon name. */
    icon: string;
}

/** Paths follow HANDOFF.md section 10, under /food. Recipes is the index. */
export const foodPages: FoodPage[] = [
    { path: '', label: 'Recipes', short: 'Recipes', icon: 'menu_book' },
    { path: 'plan', label: 'Meal plan', short: 'Plan', icon: 'calendar_month' },
    { path: 'grocery', label: 'Grocery list', short: 'Grocery', icon: 'shopping_cart' },
    { path: 'storage', label: 'On hand', short: 'On hand', icon: 'kitchen' },
    { path: 'ingredients', label: 'Ingredients', short: 'Ingredients', icon: 'egg' },
    { path: 'settings', label: 'Settings', short: 'Settings', icon: 'settings' },
];

export const foodRoutes: Routes = [
    {
        path: 'sign-in',
        title: 'Sign in · Food Dashboard',
        component: SignIn,
        canActivate: [signedOut],
    },
    {
        path: '',
        component: FoodShell,
        canActivate: [signedIn],
        // Screens arrive in stages 4 and 5; until then each page is an empty state.
        children: foodPages.map((page) => ({
            path: page.path,
            pathMatch: 'full' as const,
            title: `${page.label} · Food Dashboard`,
            component: EmptyPage,
        })),
    },
];
