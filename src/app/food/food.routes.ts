import { Routes } from '@angular/router';
import { signedIn, signedOut } from './auth.guard';
import { EmptyPage } from './empty-page/empty-page';
import { Grocery } from './grocery/grocery';
import { Plan } from './plan/plan';
import { Library } from './recipes/library';
import { RecipeView } from './recipes/recipe-view';
import { FoodShell } from './shell/shell';
import { SignIn } from './sign-in/sign-in';
import { Storage } from './storage/storage';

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
        // Screens not built yet are an empty state.
        children: [
            { path: '', pathMatch: 'full', title: 'Recipes · Food Dashboard', component: Library },
            { path: 'recipe/:id', component: RecipeView },
            { path: 'plan', title: 'Meal plan · Food Dashboard', component: Plan },
            { path: 'grocery', title: 'Grocery list · Food Dashboard', component: Grocery },
            { path: 'storage', title: 'On hand · Food Dashboard', component: Storage },
            { path: 'storage/:tab', title: 'On hand · Food Dashboard', component: Storage },
            ...foodPages
                .filter((page) => page.path && !['plan', 'grocery', 'storage'].includes(page.path))
                .map((page) => ({
                    path: page.path,
                    title: `${page.label} · Food Dashboard`,
                    component: EmptyPage,
                })),
        ],
    },
];
