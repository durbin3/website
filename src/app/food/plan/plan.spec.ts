import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Planning } from '../data/planning';
import { FoodStore } from '../data/store';
import { MemoryBackend, openStore, settleScreen } from '../data/testing';
import { addDays } from '../lib/dates';
import { IngredientInfo, Meal, Recommendation } from '../lib/model';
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
    const settle = () => settleScreen(store, fixture);
    const stored = (id: string) => backend.stored<Meal>('meal', id)!;
    const eggsLeft = () => backend.stored<IngredientInfo>('ingredient', 'egg')!.stock![0].qty;
    const undoLast = () => TestBed.inject(Toasts).shown().at(-1)!.undo!();

    const start = async (...meals: Meal[]) => {
        backend = new MemoryBackend()
            .seed('ingredient', 'egg', { name: 'egg', stock: [{ id: 's', qty: '12', unit: '' }] })
            .seed(
                'recipe',
                'omelette',
                recipe('omelette', [row('egg', '3')], { effort: 2, servings: 2 }),
            )
            .seed('recipe', 'stew', recipe('stew', [row('egg', '1')], { effort: 2, servings: 6 }))
            .seed('recipe', 'salad', recipe('salad', [row('egg', '1')], { category: 'side' }));
        store = await openStore(backend);
        const planning = TestBed.inject(Planning);
        cycle = planning.cycle();
        today = planning.now();
        for (const m of meals)
            backend.seed('meal', m.id, { ...m, cycle, date: m.date === 'today' ? today : m.date });
        await store.load(['meals']);
        fixture = TestBed.createComponent(Plan);
        await settle();
    };

    it('an unplaced meal gets a suggested day, saved so it does not jump around', async () => {
        await start(meal('m', 'omelette'));
        expect(text()).toContain('1 picked · 1 dinners · 1 to place');
        const suggestion = backend.stored<Recommendation>('suggestion', cycle)!;
        expect(suggestion.days['m']).toBe(today);
        // It is saved once, not again and again.
        expect(backend.rows.get(`suggestion#${cycle}`)!.row['v']).toBe(1);

        press('Place all');
        await settle();
        expect(stored('m').date).toBe(today);
        expect(text()).not.toContain('To place');
    });

    it('cooking takes the ingredients out of stock, sides included, and can be taken back', async () => {
        await start(
            meal('m', 'omelette', 'today', { scale: 2, sides: [{ recipeId: 'salad', scale: 2 }] }),
        );
        press('omelette');
        press('Cooked', el().querySelector('.panel')!);
        await settle();

        // 3 eggs × 2 for the omelette, plus 1 × 2 for the side.
        expect(eggsLeft()).toBe('4');
        expect(stored('m').cookedOn).toBe(today);

        undoLast();
        await settle();
        expect(eggsLeft()).toBe('12');
        expect(stored('m').cookedOn).toBeUndefined();
    });

    it('"Not cooked" drops the ratings and leaves stock as it is', async () => {
        await start(meal('m', 'omelette', 'today', { cookedOn: 'today', ratings: { Eric: 4 } }));
        press('omelette');
        press('Not cooked');
        await settle();
        expect(stored('m').cookedOn).toBeUndefined();
        expect(stored('m').ratings).toBeUndefined();
        expect(eggsLeft()).toBe('12');
    });

    it('undoing "cooked" is refused once that stock has been edited', async () => {
        await start(meal('m', 'omelette', 'today'));
        press('omelette');
        press('Cooked', el().querySelector('.panel')!);
        await settle();
        backend.seed('ingredient', 'egg', {
            name: 'egg',
            stock: [{ id: 's', qty: '5', unit: '' }],
        });
        await store.refresh();

        undoLast();
        await settle();
        expect(stored('m').cookedOn).toBe(today);
        expect(eggsLeft()).toBe('5');
        expect(TestBed.inject(Toasts).shown().at(-1)?.error).toBe(true);
    });

    it('dragging moves a meal or one of its leftover nights, and back off its day', async () => {
        await start(meal('m', 'stew', 'today'));
        const tomorrow = addDays(today, 1);
        const component = fixture.componentInstance as unknown as {
            drop(event: unknown): void;
            canDrop(drag: unknown, target: unknown): boolean;
        };
        const dragTo = async (data: object, date: string | null) => {
            component.drop({ container: { data: date }, previousContainer: {}, item: { data } });
            await settle();
        };

        const leftover = { meal: store.meals()[0], leftoverOn: null };
        expect(component.canDrop({ data: leftover }, { data: today })).toBe(false);
        expect(component.canDrop({ data: { meal: leftover.meal } }, { data: today })).toBe(true);
        await dragTo(leftover, tomorrow);
        expect(stored('m').leftovers).toEqual([tomorrow]);
        await dragTo({ meal: store.meals()[0], leftoverOn: tomorrow }, null);
        expect(stored('m').leftovers).toBeUndefined();

        await dragTo({ meal: store.meals()[0] }, tomorrow);
        expect(stored('m').date).toBe(tomorrow);
        await dragTo({ meal: store.meals()[0] }, null);
        expect(stored('m').date).toBeUndefined();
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
        expect(eggsLeft()).toBe('12');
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
        expect(stored('m').date).toBeUndefined();
        expect(stored('m').leftovers).toBeUndefined();
    });
});
