import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Planning } from '../data/planning';
import { MemoryBackend, openStore, saved } from '../data/testing';
import { FoodStore } from '../data/store';
import { GroceryExtra, StockItem, Tick } from '../lib/model';
import { meal, recipe, row } from '../lib/testing';
import { Toasts } from '../toasts/toasts';
import { Grocery } from './grocery';

describe('Grocery list', () => {
    let backend: MemoryBackend;
    let store: FoodStore;
    let fixture: ComponentFixture<Grocery>;
    let cycle: string;

    const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
    const lineNames = () =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll('.lines .name')].map((e) => e.textContent!.trim());
    const tick = (name: string) => {
        const labels = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.lines label')];
        labels.find((l) => l.textContent!.includes(name))!.querySelector('input')!.click();
        fixture.detectChanges();
    };
    const press = (label: string) => {
        const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button')];
        buttons.find((b) => b.textContent!.trim() === label)!.click();
        fixture.detectChanges();
    };

    beforeEach(async () => {
        backend = new MemoryBackend()
            .seed('ingredient', 'chicken', { name: 'chicken', section: 'meat', purchase: { qty: '2', unit: 'lb' } })
            .seed('ingredient', 'rice', { name: 'rice', section: 'dry' })
            .seed('ingredient', 'salt', { name: 'salt', staple: true })
            .seed('recipe', 'dinner', recipe('dinner', [row('chicken', '3', 'lb'), row('rice', '1', 'cup'), row('salt', '1', 'tsp')]))
            .seed('recipe', 'done', recipe('done', [row('rice', '9', 'cup')]));
        store = await openStore(backend);
        cycle = TestBed.inject(Planning).cycle();
        // One meal still to make, and one already cooked, which needs nothing.
        backend.seed('meal', 'm1', meal('m1', 'dinner', null, { cycle }));
        backend.seed('meal', 'm2', meal('m2', 'done', null, { cycle, cookedId: 'c' }));
        await store.load();
        fixture = TestBed.createComponent(Grocery);
        fixture.detectChanges();
    });

    it('lists what the meals still to be made need, by store section, then staples', () => {
        expect(lineNames()).toEqual(['Chicken', 'Rice', 'Salt']);
        expect(text()).toContain('4 lb (2 packs)');
        expect(text()).toContain('1 cup');
        expect(text()).toContain('0 of 3');
    });

    it('a tick is stored, so the other phone sees it', async () => {
        tick('Chicken');
        await saved(store);
        expect(backend.all<Tick>('tick')).toEqual([{ cycle, line: 'chicken', amount: '4 lb (2 packs)' }]);
        expect(text()).toContain('1 of 3');
    });

    it('a tick clears itself when the amount changes', async () => {
        tick('Chicken');
        await saved(store);
        backend.seed('stock', 's', { id: 's', ingredientId: 'chicken', qty: '2', unit: 'lb' });
        await store.load();
        fixture.detectChanges();
        expect(text()).toContain('2 lb');
        expect(text()).toContain('0 of 3');
    });

    it('done shopping adds ticked lines to stock and leaves the rest on the list; undo reverses it', async () => {
        const extra: GroceryExtra = { id: 'x', cycle, name: 'Paper towels' };
        backend.seed('extra', 'x', extra);
        await store.load();
        fixture.detectChanges();

        tick('Chicken');
        tick('Salt');
        tick('Paper towels');
        press('Done shopping');
        await saved(store);
        fixture.detectChanges();

        const stock = backend.all<StockItem>('stock').map((s) => `${s.ingredientId}:${s.qty ?? ''} ${s.unit ?? ''}`.trim());
        expect(stock.sort()).toEqual(['chicken:4 lb', 'salt:']);
        expect(lineNames()).toEqual(['Rice']);
        expect(backend.all('tick')).toEqual([]);
        expect(backend.all('extra')).toEqual([]);

        // Undo is offered on the toast, which the shell shows.
        TestBed.inject(Toasts).shown().at(-1)!.undo!();
        await saved(store);
        fixture.detectChanges();
        expect(backend.all('stock')).toEqual([]);
        expect(lineNames()).toEqual(['Chicken', 'Rice', 'Paper towels', 'Salt']);
        expect(text()).toContain('3 of 4');
    });
});
