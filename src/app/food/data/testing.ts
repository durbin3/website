/** Helpers for the store and screen specs: a store over in-memory tables, seeded with items. */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ItemKind, sortKey } from '../lib/model';
import { FOOD_BACKEND, RowsBackend } from './backend';
import { FoodStore } from './store';
import { Fields, fromRow, toRow, withListFacts } from './tables';

/** The tables in memory. Two stores can share one, to play two people. */
export class MemoryBackend extends RowsBackend {
    /** Store an item as if someone had just saved it. */
    seed(kind: ItemKind, id: string, contents: object): this {
        const sk = sortKey(kind, id);
        const version = Number(this.rows.get(sk)?.row['v'] ?? 0) + 1;
        const fields = kind === 'recipe' ? withListFacts(contents as Fields) : (contents as Fields);
        this.rows.set(sk, toRow(sk, version, fields));
        return this;
    }

    /** One item's stored contents. */
    stored<T>(kind: ItemKind, id: string): T | undefined {
        const entry = this.rows.get(sortKey(kind, id));
        return entry && (fromRow(entry.table, entry.row).data as T);
    }

    /** The stored contents of every item of one kind. */
    all<T>(kind: ItemKind): T[] {
        return [...this.rows]
            .filter(([sk]) => sk.startsWith(`${kind}#`))
            .map(([, { table, row }]) => fromRow(table, row).data as T);
    }
}

/** Set up the testing module over `backend` and load the store. */
export async function openStore(backend: RowsBackend): Promise<FoodStore> {
    TestBed.configureTestingModule({
        providers: [
            // Any link a screen follows goes nowhere, quietly.
            provideRouter([{ path: '**', children: [] }]),
            { provide: FOOD_BACKEND, useValue: backend },
        ],
    });
    const store = TestBed.inject(FoodStore);
    await store.load(['settings', 'ingredients', 'meals', 'amounts']);
    return store;
}

/** Wait for every queued save to reach storage. */
export const saved = (store: FoodStore): Promise<boolean> => store.change();

// A screen may ask for more once its first load is in, so a few rounds are needed.
const LOAD_ROUNDS = 4;

/** Wait until a screen has loaded what it needs, saved its changes, and shown the outcome. */
export async function settleScreen(
    store: FoodStore,
    fixture: ComponentFixture<unknown>,
): Promise<void> {
    for (let round = 0; round < LOAD_ROUNDS; round++) {
        fixture.detectChanges();
        await saved(store);
        await new Promise((done) => setTimeout(done));
    }
    fixture.detectChanges();
}
