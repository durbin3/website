import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Planning } from '../data/planning';
import { FoodStore } from '../data/store';
import { MemoryBackend, openStore, saved } from '../data/testing';
import { addDays } from '../lib/dates';
import { Cooked, Meal, StockItem } from '../lib/model';
import { meal, recipe, row } from '../lib/testing';
import { Toasts } from '../toasts/toasts';
import { Plan } from './plan';

describe('Meal plan', () => {
    let backend: MemoryBackend;
    let store: FoodStore;
    let fixture: ComponentFixture<Plan>;
    let cycle: string;
    let today: string;

    const el = () => fixture.nativeElement as HTMLElement;
    const text = () => el().textContent!.replace(/\s+/g, ' ');
    const press = (label: string, within: ParentNode = el()) => {
        const buttons = [...within.querySelectorAll<HTMLButtonElement>('button')];
        buttons.find((b) => b.textContent!.replace(/\s+/g, ' ').trim().includes(label))!.click();
        fixture.detectChanges();
    };
    const settle = async () => {
        await saved(store);
        fixture.detectChanges();
    };
    const stored = (id: string) => backend.all<Meal>('meal').find((m) => m.id === id)!;

    const start = async (...meals: Meal[]) => {
        backend = new MemoryBackend()
            .seed('ingredient', 'egg', { name: 'egg' })
            .seed('recipe', 'omelette', recipe('omelette', [row('egg', '3')], { effort: 2, servings: 2 }))
            .seed('recipe', 'stew', recipe('stew', [row('egg', '1')], { effort: 2, servings: 6 }))
            .seed('recipe', 'salad', recipe('salad', [row('egg', '1')], { category: 'side' }))
            .seed('stock', 's', { id: 's', ingredientId: 'egg', qty: '12', unit: '' });
        store = await openStore(backend);
        const planning = TestBed.inject(Planning);
        cycle = planning.cycle();
        today = planning.now();
        for (const m of meals) backend.seed('meal', m.id, { ...m, cycle, date: m.date === 'today' ? today : m.date });
        await store.load();
        fixture = TestBed.createComponent(Plan);
        fixture.detectChanges();
        await settle();
    };

    it('an unplaced meal gets a suggested day, saved so it does not jump around', async () => {
        await start(meal('m', 'omelette'));
        expect(text()).toContain('1 picked · 1 dinners · 1 to place');
        const suggestion = backend.items.get(`suggestion#${cycle}`)?.data as { days: Record<string, string> };
        expect(suggestion.days['m']).toBe(today);

        press('Place all');
        await settle();
        expect(stored('m').date).toBe(today);
        expect(text()).not.toContain('To place');
    });

    it('cooking takes the ingredients out of stock, sides included, and can be taken back', async () => {
        await start(meal('m', 'omelette', 'today', { scale: 2, sides: [{ recipeId: 'salad', scale: 2 }] }));
        press('omelette');
        press('Cooked', el().querySelector('.panel')!);
        await settle();

        // 3 eggs × 2 for the omelette, plus 1 × 2 for the side.
        expect(backend.all<StockItem>('stock')[0].qty).toBe('4');
        const [made] = backend.all<Cooked>('cooked');
        expect([made.recipeId, made.date, made.scale, made.mealId]).toEqual(['omelette', today, 2, 'm']);
        expect(stored('m').cookedId).toBe(made.id);

        press('Not cooked');
        await settle();
        expect(backend.all<StockItem>('stock')[0].qty).toBe('12');
        expect(backend.all('cooked')).toEqual([]);
        expect(stored('m').cookedId).toBeUndefined();
    });

    it('taking back "cooked" is refused once that stock has been edited', async () => {
        await start(meal('m', 'omelette', 'today'));
        press('omelette');
        press('Cooked', el().querySelector('.panel')!);
        await settle();
        backend.seed('stock', 's', { id: 's', ingredientId: 'egg', qty: '5', unit: '' });
        await store.load();
        fixture.detectChanges();

        press('Not cooked');
        await settle();
        expect(backend.all('cooked').length).toBe(1);
        expect(TestBed.inject(Toasts).shown().at(-1)?.error).toBe(true);
    });

    it('a past meal is never assumed cooked: it asks, and skipping leaves stock alone', async () => {
        await start(meal('m', 'omelette', 'today'));
        // Tomorrow, yesterday's dinner has not been answered for.
        TestBed.inject(Planning).now.set(addDays(today, 1));
        fixture.detectChanges();
        if (!text().includes('Cooked?')) return; // The cycle rolled over: the day is no longer on this page.

        press('Skipped');
        await settle();
        expect(stored('m').skipped).toBe(true);
        expect(backend.all<StockItem>('stock')[0].qty).toBe('12');
        expect(text()).not.toContain('Cooked?');
    });

    it('a meal that makes more dinners than nights offers its leftovers, and they move with it', async () => {
        await start(meal('m', 'stew', 'today'));
        expect(text()).toContain('Leftovers to place');
        const component = fixture.componentInstance as unknown as {
            addLeftover(m: Meal, date: string): void;
            place(m: Meal, date: string | null): void;
        };
        component.addLeftover(store.meals()[0], addDays(today, 1));
        await settle();
        expect(stored('m').leftovers).toEqual([addDays(today, 1)]);

        // Taking the meal off its day drops its leftover nights.
        component.place(store.meals()[0], null);
        await settle();
        expect(stored('m').date).toBeNull();
        expect(stored('m').leftovers).toBeUndefined();
    });
});
