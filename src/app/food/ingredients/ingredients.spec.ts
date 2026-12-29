import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FoodStore } from '../data/store';
import { MemoryBackend, openStore, saved, settleScreen } from '../data/testing';
import { IngredientInfo, Meal, Recipe, Settings } from '../lib/model';
import { meal, recipe, row } from '../lib/testing';
import { SettingsPage } from '../settings/settings';
import { Toasts } from '../toasts/toasts';
import { Ingredients } from './ingredients';

describe('Ingredients', () => {
    let backend: MemoryBackend;
    let store: FoodStore;
    let fixture: ComponentFixture<Ingredients>;

    const el = () => fixture.nativeElement as HTMLElement;
    const info = (id: string) => backend.stored<IngredientInfo>('ingredient', id);
    const select = async (id: string) => {
        fixture.componentRef.setInput('id', id);
        fixture.detectChanges();
    };
    const settle = () => settleScreen(store, fixture);
    const press = (label: string) => {
        const buttons = [...el().querySelectorAll<HTMLButtonElement>('button')];
        buttons.find((b) => b.textContent!.replace(/\s+/g, ' ').trim().includes(label))!.click();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        backend = new MemoryBackend()
            .seed('ingredient', 'butter', { name: 'butter', section: 'dairy' })
            .seed('ingredient', 'salted-butter', {
                name: 'salted butter',
                staple: true,
                stock: [{ id: 's', location: 'fridge' }],
            })
            .seed('ingredient', 'saffron', { name: 'saffron' })
            .seed(
                'recipe',
                'toast',
                recipe('toast', [row('salted-butter', '1', 'tbsp'), row('mystery', '1')]),
            )
            .seed(
                'recipe',
                'cake',
                recipe('cake', [row('butter', '1', 'cup'), row('butter', '1', 'lb')]),
            );
        store = await openStore(backend);
        fixture = TestBed.createComponent(Ingredients);
        await settle();
    });

    it('lists every ingredient and counts what needs attention', () => {
        const chips = [...el().querySelectorAll('.chips .chip')].map((c) =>
            c.textContent!.replace(/\s+/g, ' ').trim(),
        );
        expect(chips).toEqual([
            'All 4',
            'No section 2',
            'Staples 1',
            'Needs conversion 1', // butter is used in cups and pounds
            'Possible duplicates 2', // butter / salted butter
            'Not registered 1', // "mystery" is used by a recipe only
            'Unused 1', // saffron
        ]);
    });

    it('renaming keeps the old name as another name', async () => {
        await select('saffron');
        const name = el().querySelector<HTMLInputElement>('.title')!;
        name.value = 'Saffron threads';
        name.dispatchEvent(new Event('change'));
        await settle();
        expect(info('saffron')).toEqual({ name: 'Saffron threads', aliases: ['saffron'] });
    });

    it('marking look-alikes separate is stored on both sides and stops the flag', async () => {
        await select('butter');
        press('Separate');
        await settle();
        expect(info('butter')?.separateFrom).toEqual(['salted-butter']);
        expect(info('salted-butter')?.separateFrom).toEqual(['butter']);
        expect(el().textContent).not.toContain('Same as');
    });

    it('merging moves recipes and stock in one save, and Undo puts everything back', async () => {
        spyOn(window, 'confirm').and.returnValue(true);
        await select('butter');
        press('Keep “butter”');
        await settle();

        expect(info('salted-butter')).toBeUndefined();
        expect(info('butter')?.aliases).toEqual(['salted butter']);
        expect(info('butter')?.staple).toBe(true);
        const toast = backend.all<Recipe>('recipe').find((r) => r.id === 'toast')!;
        expect(toast.ingredients[0].original?.ingredientId).toBe('butter');
        expect(info('butter')?.stock).toEqual([{ id: 's', location: 'fridge' }]);

        TestBed.inject(Toasts).shown().at(-1)!.undo!();
        await settle();
        expect(info('salted-butter')).toEqual({
            name: 'salted butter',
            staple: true,
            stock: [{ id: 's', location: 'fridge' }],
        });
        expect(info('butter')).toEqual({ name: 'butter', section: 'dairy' });
    });
});

describe('Settings', () => {
    it('changing the last trip moves the cycle start, and every meal’s cycle with it, in one save', async () => {
        const backend = new MemoryBackend()
            .seed('settings', '', { cycleStart: '2026-10-19' })
            .seed('meal', 'dated', meal('dated', 'x', '2026-11-03', { cycle: '2026-11-02' }))
            .seed('meal', 'undated', meal('undated', 'x', null, { cycle: '2026-11-02' }));
        const store = await openStore(backend);
        const fixture = TestBed.createComponent(SettingsPage);
        await settleScreen(store, fixture);

        // Shopping moved a week later: cycles now start on Mondays Oct 26, Nov 9, …
        const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>(
            '#last-trip',
        )!;
        input.value = '2026-11-08';
        input.dispatchEvent(new Event('change'));
        await saved(store);

        expect(backend.stored<Settings>('settings', '')!.cycleStart).toBe('2026-11-09');
        const cycles = Object.fromEntries(store.meals().map((m: Meal) => [m.id, m.cycle]));
        expect(cycles).toEqual({ dated: '2026-10-26', undated: '2026-10-26' });
    });
});
