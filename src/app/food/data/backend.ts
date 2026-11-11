import { InjectionToken, inject } from '@angular/core';
import { FoodAuth } from '../auth';
import { StoredItem } from '../lib/model';

/** One item write. Several in one call succeed or fail together. */
export interface WriteOp {
    sk: string;
    /** The new contents, or null to delete the item. */
    data: unknown | null;
    /** The version this write is based on; null means the item must not exist yet. */
    expect: number | null;
}

/** Someone else changed one of the items first, so nothing was written. */
export class ConflictError extends Error {
    constructor() {
        super('Changed by someone else');
        this.name = 'ConflictError';
    }
}

/**
 * Where the items live. The DynamoDB table and the local-mode browser storage both fit
 * this: load everything in one go, and write items with a version check.
 */
export interface FoodBackend {
    loadAll(): Promise<StoredItem[]>;
    /** Writes every op or none. A written item's version becomes `(expect ?? 0) + 1`. */
    write(ops: WriteOp[]): Promise<void>;
}

const STORAGE_KEY = 'food.items';
// Written by `npm run food:convert` and never committed.
const SEED_URL = 'food-local/items.json';

/**
 * Local mode: items in this browser's storage, seeded once from the converted data file
 * when there is one. It checks versions the same way the table will, so the store's
 * conflict handling is exercised without AWS.
 */
export class LocalBackend implements FoodBackend {
    async loadAll(): Promise<StoredItem[]> {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored != null) return JSON.parse(stored);
        const seed = await this.seed();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
        return seed;
    }

    async write(ops: WriteOp[]): Promise<void> {
        const items = new Map((await this.loadAll()).map((item) => [item.sk, item]));
        if (ops.some((op) => (items.get(op.sk)?.v ?? null) !== op.expect))
            throw new ConflictError();
        for (const op of ops) {
            if (op.data == null) items.delete(op.sk);
            else items.set(op.sk, { sk: op.sk, v: (op.expect ?? 0) + 1, data: op.data });
        }
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...items.values()]));
    }

    private async seed(): Promise<StoredItem[]> {
        try {
            const response = await fetch(SEED_URL);
            // The dev server answers a missing file with the app's HTML, so check it is JSON.
            if (!response.ok || !response.headers.get('content-type')?.includes('json')) return [];
            return await response.json();
        } catch {
            return [];
        }
    }
}

/** A signed-in build before the table is wired up: says so instead of losing edits quietly. */
class UnconnectedBackend implements FoodBackend {
    async loadAll(): Promise<StoredItem[]> {
        throw new Error('Data storage is not connected yet');
    }
    async write(): Promise<void> {
        throw new Error('Data storage is not connected yet');
    }
}

export const FOOD_BACKEND = new InjectionToken<FoodBackend>('FoodBackend', {
    providedIn: 'root',
    factory: () => (inject(FoodAuth).local ? new LocalBackend() : new UnconnectedBackend()),
});
