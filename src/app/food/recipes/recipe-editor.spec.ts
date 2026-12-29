import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FoodStore } from '../data/store';
import { MemoryBackend, openStore, settleScreen } from '../data/testing';
import { IngredientInfo, Meal, Recipe } from '../lib/model';
import { meal, recipe, row } from '../lib/testing';
import { RecipeEditor } from './recipe-editor';

describe('Recipe editor', () => {
    let backend: MemoryBackend;
    let store: FoodStore;
    let fixture: ComponentFixture<RecipeEditor>;

    const el = () => fixture.nativeElement as HTMLElement;
    const type = (selector: string, value: string, index = 0) => {
        const input = el().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(selector)[
            index
        ];
        input.value = value;
        input.dispatchEvent(new Event('input'));
        fixture.detectChanges();
    };
    const press = (label: string) => {
        const buttons = [...el().querySelectorAll<HTMLButtonElement>('button')];
        buttons.find((b) => b.textContent!.replace(/\s+/g, ' ').trim().includes(label))!.click();
        fixture.detectChanges();
    };
    const settle = () => settleScreen(store, fixture);
    const stored = (id: string) => backend.stored<Recipe>('recipe', id);
    const open = async (id?: string) => {
        store = await openStore(backend);
        fixture = TestBed.createComponent(RecipeEditor);
        if (id) fixture.componentRef.setInput('id', id);
        await settle();
    };

    beforeEach(() => {
        backend = new MemoryBackend()
            .seed('ingredient', 'black-pepper', { name: 'pepper', aliases: ['black pepper'] })
            .seed('ingredient', 'egg', { name: 'egg' })
            .seed(
                'recipe',
                'omelette',
                recipe('omelette', [row('egg', '3')], {
                    steps: ['Beat.', 'Fry.'],
                    pairsWith: ['salad'],
                }),
            )
            .seed('recipe', 'salad', recipe('salad', [row('egg', '1')], { category: 'side' }));
    });

    it('creating links typed names to ingredients, makes new ones, and drops blank rows and steps', async () => {
        await open();
        type('.title', 'Pepper Eggs');
        press('+ Add ingredient');
        press('+ Add ingredient');
        press('+ Add ingredient');
        type('.qty', '2', 0);
        type('.item input', 'Large Eggs', 0);
        type('.item input', 'Black Pepper', 1);
        type('.qty', 'a pinch', 1);
        type('.item input', 'Smoked Paprika', 2);
        press('+ Add step');
        press('+ Add step');
        type('.step textarea', 'Mix and cook.', 0);

        // The name that matches nothing is marked as new before saving.
        expect([...el().querySelectorAll('.pill')].map((p) => p.textContent!.trim())).toEqual([
            '= egg',
            '= pepper',
            'new',
        ]);
        expect(fixture.componentInstance.dirty()).toBe(true);

        press('Create recipe');
        await settle();

        const made = stored('pepper-eggs')!;
        expect(made.name).toBe('Pepper Eggs');
        expect(
            made.ingredients.map((i) => [
                i.original,
                i.modified?.ingredientId,
                i.modified?.quantity,
            ]),
        ).toEqual([
            [null, 'egg', '2'],
            [null, 'black-pepper', 'a pinch'],
            [null, 'smoked-paprika', ''],
        ]);
        expect(made.ingredients[0].modified).toEqual({
            quantity: '2',
            unit: '',
            ingredientId: 'egg',
            note: '',
        });
        expect(made.steps).toEqual(['Mix and cook.']);
        expect(backend.stored<IngredientInfo>('ingredient', 'smoked-paprika')).toEqual({
            name: 'Smoked Paprika',
        });
        expect(fixture.componentInstance.dirty()).toBe(false);
    });

    it('an edited imported line is kept beside the original; editing it back clears the change', async () => {
        await open('omelette');
        type('.qty', '4');
        expect(el().querySelector('.row')!.classList).toContain('changed');
        press('Save changes');
        await settle();
        const line = stored('omelette')!.ingredients[0];
        expect([line.original?.quantity, line.modified?.quantity]).toEqual(['3', '4']);

        type('.qty', '3');
        press('Save changes');
        await settle();
        expect(stored('omelette')!.ingredients[0].modified).toBeNull();
        // Fields the editor does not show are kept.
        expect(stored('omelette')!.pairsWith).toEqual(['salad']);
    });

    it('steps move with their order, and nothing is saved until Save', async () => {
        await open('omelette');
        press('↓');
        expect(stored('omelette')!.steps).toEqual(['Beat.', 'Fry.']);
        press('Save changes');
        await settle();
        expect(stored('omelette')!.steps).toEqual(['Fry.', 'Beat.']);
    });

    it('deleting a recipe takes its planned meals and its place as a side with it, but not history', async () => {
        backend
            .seed('meal', 'planned', meal('planned', 'salad'))
            .seed('meal', 'made', meal('made', 'salad', '2026-10-01', { cookedOn: '2026-10-01' }))
            .seed(
                'meal',
                'with-side',
                meal('with-side', 'omelette', null, { sides: [{ recipeId: 'salad', scale: 1 }] }),
            );
        spyOn(window, 'confirm').and.returnValue(true);
        await open('salad');
        press('Delete recipe');
        await settle();

        expect(stored('salad')).toBeUndefined();
        const meals = Object.fromEntries(backend.all<Meal>('meal').map((m) => [m.id, m]));
        expect(Object.keys(meals).sort()).toEqual(['made', 'with-side']);
        expect(meals['with-side'].sides).toBeUndefined();
        expect(stored('omelette')!.pairsWith).toBeUndefined();
    });
});
