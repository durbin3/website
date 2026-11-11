// Helpers for screen specs: a store over in-memory storage, seeded with items.
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ItemKind, StoredItem, sortKey } from '../lib/model';
import { ConflictError, FOOD_BACKEND, FoodBackend, WriteOp } from './backend';
import { FoodStore } from './store';

/** Storage in memory, with the table's version check. */
export class MemoryBackend implements FoodBackend {
    readonly items = new Map<string, StoredItem>();

    seed(kind: ItemKind, id: string, data: unknown): this {
        this.items.set(sortKey(kind, id), { sk: sortKey(kind, id), v: 1, data });
        return this;
    }

    /** The stored contents of every item of one kind. */
    all<T>(kind: ItemKind): T[] {
        return [...this.items.values()].filter((i) => i.sk.startsWith(`${kind}#`)).map((i) => i.data as T);
    }

    async loadAll(): Promise<StoredItem[]> {
        return structuredClone([...this.items.values()]);
    }

    async write(ops: WriteOp[]): Promise<void> {
        if (ops.some((op) => (this.items.get(op.sk)?.v ?? null) !== op.expect)) throw new ConflictError();
        for (const op of ops) {
            if (op.data == null) this.items.delete(op.sk);
            else this.items.set(op.sk, { sk: op.sk, v: (op.expect ?? 0) + 1, data: structuredClone(op.data) });
        }
    }
}

/** Set up the testing module over `backend` and load the store. */
export async function openStore(backend: MemoryBackend): Promise<FoodStore> {
    TestBed.configureTestingModule({
        providers: [
            // Any link a screen follows goes nowhere, quietly.
            provideRouter([{ path: '**', children: [] }]),
            { provide: FOOD_BACKEND, useValue: backend },
        ],
    });
    const store = TestBed.inject(FoodStore);
    await store.load();
    return store;
}

/** Wait for every queued save to reach storage. */
export const saved = (store: FoodStore) => store.change();
