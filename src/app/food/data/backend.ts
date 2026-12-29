/**
 * Where the dashboard's rows live: the DynamoDB tables when signed in, or this browser's storage in local mode.
 * The store talks only to the `FoodBackend` interface.
 */
import { InjectionToken, inject } from '@angular/core';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
    DeleteCommand,
    DynamoDBDocumentClient,
    GetCommand,
    PutCommand,
    QueryCommand,
    ScanCommand,
    TransactWriteCommand,
    UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { fetchAuthSession } from 'aws-amplify/auth';
import outputs from '../../../../amplify_outputs.json';
import { FoodAuth } from '../auth';
import { StoredItem } from '../lib/model';
import {
    Fields,
    Row,
    TableName,
    TableRows,
    fromRow,
    keyFieldsOf,
    rowKeyOf,
    toRow,
    toStoredFields,
} from './tables';

/** One item write. Several in one call succeed or fail together. */
export interface WriteOp {
    sk: string;
    /** The version this write is based on; null means the item must not exist yet. */
    expect: number | null;
    /** The fields to write: all of them for a new item, only the changed ones otherwise. Null deletes the item. */
    set: Fields | null;
    /** Names of fields to take off the item. */
    remove?: string[];
}

/** Someone else changed one of the items first, so nothing was written. */
export class ConflictError extends Error {
    constructor() {
        super('Changed by someone else');
        this.name = 'ConflictError';
    }
}

export interface FoodBackend {
    /**
     * Every row of a table.
     *
     * @param fields The fields to load, to leave out the bulky ones. Omit for all of them.
     */
    loadTable(table: TableName, fields?: readonly string[]): Promise<StoredItem[]>;
    /**
     * One shopping trip's grocery rows.
     *
     * @param trip The first Monday of the trip's cycle, such as "2026-12-28".
     */
    loadTrip(trip: string): Promise<StoredItem[]>;
    /** One whole item, or null when there is none. */
    loadItem(sk: string): Promise<StoredItem | null>;
    /** Writes every op or none. A written item's version becomes `(expect ?? 0) + 1`. */
    write(ops: WriteOp[]): Promise<void>;
}

const pickFields = (table: TableName, row: Row, fields: readonly string[]): Row =>
    Object.fromEntries(
        [...keyFieldsOf(table), 'v', ...fields]
            .filter((name) => name in row)
            .map((name) => [name, row[name]]),
    );

/**
 * Rows held in memory with the tables' version check.
 * Local mode saves them to the browser, and tests use them as they are.
 */
export class RowsBackend implements FoodBackend {
    /** Every row by its item's store id. */
    readonly rows = new Map<string, { table: TableName; row: Row }>();

    async loadTable(table: TableName, fields?: readonly string[]): Promise<StoredItem[]> {
        return [...this.rows.values()]
            .filter((entry) => entry.table === table)
            .map(({ row }) => (fields ? pickFields(table, row, fields) : row))
            .map((row) => fromRow(table, structuredClone(row)));
    }

    async loadTrip(trip: string): Promise<StoredItem[]> {
        return (await this.loadTable('grocery')).filter((item) => item.sk.split('#')[1] === trip);
    }

    async loadItem(sk: string): Promise<StoredItem | null> {
        const entry = this.rows.get(sk);
        return entry ? fromRow(entry.table, structuredClone(entry.row)) : null;
    }

    async write(ops: WriteOp[]): Promise<void> {
        const versionOf = (sk: string): number | null =>
            (this.rows.get(sk)?.row['v'] as number) ?? null;
        if (ops.some((op) => versionOf(op.sk) !== op.expect)) throw new ConflictError();
        for (const op of ops) {
            if (!op.set) {
                this.rows.delete(op.sk);
                continue;
            }
            const { table, row } = toRow(op.sk, (op.expect ?? 0) + 1, op.set);
            const merged: Row = { ...this.rows.get(op.sk)?.row, ...structuredClone(row) };
            for (const name of [...(op.remove ?? []), ...toStoredFields(op.sk, op.set).cleared])
                delete merged[name];
            this.rows.set(op.sk, { table, row: merged });
        }
    }

    /** Add rows as they are, such as from a converted data file. */
    addRows(rowsByTable: TableRows): void {
        for (const [table, rows] of Object.entries(rowsByTable) as [TableName, Row[]][])
            for (const row of rows) this.rows.set(fromRow(table, row).sk, { table, row });
    }
}

const STORAGE_KEY = 'food.tables';
// Written by `npm run food:convert` and never committed.
const SEED_URL = 'food-local/tables.json';

/**
 * Local mode: rows in this browser's storage, seeded once from the converted data file when there is one.
 * It checks versions the way the tables do, so conflicts can be tried without AWS.
 */
export class LocalBackend extends RowsBackend {
    private seeding: Promise<void> | undefined;

    /** Another tab may have saved since, so storage is read again before each use. */
    private async sync(): Promise<void> {
        if (localStorage.getItem(STORAGE_KEY) == null) await (this.seeding ??= this.seed());
        this.rows.clear();
        this.addRows(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'));
    }

    private persist(): void {
        const rowsByTable: TableRows = {};
        for (const { table, row } of this.rows.values()) (rowsByTable[table] ??= []).push(row);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(rowsByTable));
    }

    private async seed(): Promise<void> {
        try {
            const response = await fetch(SEED_URL);
            // The dev server answers a missing file with the app's HTML, so check it is JSON.
            const isJson = !!response.headers.get('content-type')?.includes('json');
            if (response.ok && isJson) localStorage.setItem(STORAGE_KEY, await response.text());
        } catch {
            // No data file is a normal way to start: the dashboard opens empty.
        }
    }

    // `loadTrip` reads through `loadTable`, so it needs no override.
    override async loadTable(table: TableName, fields?: readonly string[]): Promise<StoredItem[]> {
        await this.sync();
        return super.loadTable(table, fields);
    }

    override async loadItem(sk: string): Promise<StoredItem | null> {
        await this.sync();
        return super.loadItem(sk);
    }

    override async write(ops: WriteOp[]): Promise<void> {
        await this.sync();
        await super.write(ops);
        this.persist();
    }
}

// DynamoDB's limit on the rows in one transaction.
export const MAX_ROWS_PER_SAVE = 100;
// Small tables refill slowly, so a burst of saves waits its turn rather than failing.
const MAX_ATTEMPTS = 8;

/** The part of the document client this uses, so tests can stand in for it. */
export interface Sender {
    send(command: object): Promise<any>;
}

/** Placeholder names for fields, because DynamoDB reserves common words such as "name" and "source". */
const placeholdersFor = (names: readonly string[]): Record<string, string> =>
    Object.fromEntries(names.map((name, index) => [`#f${index}`, name]));

/**
 * The DynamoDB tables.
 *
 * A write only succeeds while the row's `v` is still the version it was based on, so a change the other person saved
 * first is refused rather than overwritten.
 */
export class DynamoBackend implements FoodBackend {
    /**
     * @param client Sends commands signed with the signed-in user's keys.
     * @param tableNames Each table's full name in AWS, which includes a generated suffix.
     */
    constructor(
        private readonly client: Sender,
        private readonly tableNames: Record<TableName, string>,
    ) {}

    async loadTable(table: TableName, fields?: readonly string[]): Promise<StoredItem[]> {
        const names = fields && placeholdersFor([...keyFieldsOf(table), 'v', ...fields]);
        const projection = names && {
            ProjectionExpression: Object.keys(names).join(', '),
            ExpressionAttributeNames: names,
        };
        return this.loadPages(
            table,
            (start) =>
                new ScanCommand({
                    TableName: this.tableNames[table],
                    // Recipes are the one large table, and a consistent read costs double.
                    // The store ignores a row older than the one it has, so a late read there does no harm.
                    ConsistentRead: table !== 'recipes',
                    ExclusiveStartKey: start,
                    ...projection,
                }),
        );
    }

    async loadTrip(trip: string): Promise<StoredItem[]> {
        return this.loadPages(
            'grocery',
            (start) =>
                new QueryCommand({
                    TableName: this.tableNames.grocery,
                    KeyConditionExpression: 'trip = :trip',
                    ExpressionAttributeValues: { ':trip': trip },
                    ConsistentRead: true,
                    ExclusiveStartKey: start,
                }),
        );
    }

    async loadItem(sk: string): Promise<StoredItem | null> {
        const { table, key } = rowKeyOf(sk);
        const reply = await this.send(
            new GetCommand({ TableName: this.tableNames[table], Key: key, ConsistentRead: true }),
        );
        return reply.Item ? fromRow(table, reply.Item) : null;
    }

    async write(ops: WriteOp[]): Promise<void> {
        if (!ops.length) return;
        if (ops.length > MAX_ROWS_PER_SAVE)
            throw new Error(`Too many changes at once (${ops.length}, limit ${MAX_ROWS_PER_SAVE})`);
        const actions = ops.map((op) => this.actionFor(op));

        // A single row is saved on its own, because a transaction costs double.
        if (actions.length > 1) {
            await this.send(new TransactWriteCommand({ TransactItems: actions }));
            return;
        }
        const { Put, Update, Delete } = actions[0];
        if (Put) await this.send(new PutCommand(Put));
        else if (Update) await this.send(new UpdateCommand(Update));
        else await this.send(new DeleteCommand(Delete));
    }

    /** Every page of a scan or query. DynamoDB sends at most 1 MB at a time. */
    private async loadPages(
        table: TableName,
        commandFrom: (start: Row | undefined) => object,
    ): Promise<StoredItem[]> {
        const items: StoredItem[] = [];
        let start: Row | undefined;
        do {
            const page = await this.send(commandFrom(start));
            for (const row of page.Items ?? []) items.push(fromRow(table, row));
            start = page.LastEvaluatedKey;
        } while (start);
        return items;
    }

    /** One write as a transaction action: a Put for a new row, an Update of the changed fields, or a Delete. */
    private actionFor(op: WriteOp): { Put?: any; Update?: any; Delete?: any } {
        const { table, key } = rowKeyOf(op.sk);
        const TableName = this.tableNames[table];
        if (op.expect == null) {
            const { row } = toRow(op.sk, 1, op.set ?? {});
            const ConditionExpression = `attribute_not_exists(${keyFieldsOf(table)[0]})`;
            return { Put: { TableName, Item: row, ConditionExpression } };
        }
        if (!op.set) {
            return {
                Delete: {
                    TableName,
                    Key: key,
                    ConditionExpression: 'v = :expect',
                    ExpressionAttributeValues: { ':expect': op.expect },
                },
            };
        }

        // Only the changed fields are named, so fields this device never loaded stay as they are.
        const { set, cleared } = toStoredFields(op.sk, op.set);
        const setNames = Object.keys(set);
        const removedNames = [...new Set([...(op.remove ?? []), ...cleared])];
        const names = placeholdersFor([...setNames, ...removedNames]);
        const placeholders = Object.keys(names);
        const assignments = setNames.map((_, index) => `${placeholders[index]} = :f${index}`);
        const removals = placeholders.slice(setNames.length);
        const values = Object.fromEntries(setNames.map((name, index) => [`:f${index}`, set[name]]));
        return {
            Update: {
                TableName,
                Key: key,
                UpdateExpression:
                    `SET ${['v = :next', ...assignments].join(', ')}` +
                    (removals.length ? ` REMOVE ${removals.join(', ')}` : ''),
                ConditionExpression: 'v = :expect',
                ...(placeholders.length ? { ExpressionAttributeNames: names } : {}),
                ExpressionAttributeValues: {
                    ...values,
                    ':next': op.expect + 1,
                    ':expect': op.expect,
                },
            },
        };
    }

    /** Sends a command, turning DynamoDB's refusals into errors the store understands. */
    private async send(command: object): Promise<any> {
        try {
            return await this.client.send(command);
        } catch (error) {
            const { name, CancellationReasons: reasons } = error as {
                name?: string;
                CancellationReasons?: { Code?: string }[];
            };
            const hasReason = (...codes: string[]): boolean =>
                !!reasons?.some((reason) => codes.includes(reason.Code ?? ''));

            // Refused by a version check, or because another save was touching the same row: reload and retry either way.
            if (
                name === 'ConditionalCheckFailedException' ||
                name === 'TransactionConflictException' ||
                (name === 'TransactionCanceledException' &&
                    hasReason('ConditionalCheckFailed', 'TransactionConflict'))
            )
                throw new ConflictError();
            if (
                name === 'ProvisionedThroughputExceededException' ||
                name === 'ThrottlingException' ||
                hasReason('ProvisionedThroughputExceeded', 'ThrottlingError')
            )
                throw new Error('The database is busy; try again in a moment');
            throw error;
        }
    }
}

/** The tables' client, signed with the signed-in user's short-lived AWS keys. */
function createDynamoBackend(tableNames: Record<TableName, string>, region: string): DynamoBackend {
    const client = new DynamoDBClient({
        region,
        maxAttempts: MAX_ATTEMPTS,
        credentials: async () => {
            // Amplify caches these and refreshes them before they expire.
            const { credentials } = await fetchAuthSession();
            if (!credentials) throw new Error('Not signed in');
            return credentials;
        },
    });
    const documentClient = DynamoDBDocumentClient.from(client, {
        marshallOptions: { removeUndefinedValues: true },
    });
    return new DynamoBackend(documentClient, tableNames);
}

/** A build whose backend has no tables: says so instead of losing edits quietly. */
class UnconnectedBackend implements FoodBackend {
    private refuse(): never {
        throw new Error('Data storage is not connected');
    }
    async loadTable(): Promise<StoredItem[]> {
        return this.refuse();
    }
    async loadTrip(): Promise<StoredItem[]> {
        return this.refuse();
    }
    async loadItem(): Promise<StoredItem | null> {
        return this.refuse();
    }
    async write(): Promise<void> {
        this.refuse();
    }
}

export const FOOD_BACKEND = new InjectionToken<FoodBackend>('FoodBackend', {
    providedIn: 'root',
    factory: () => {
        if (inject(FoodAuth).local) return new LocalBackend();
        const { custom, auth } = outputs as {
            custom?: { foodTables?: Record<TableName, string> };
            auth?: { aws_region?: string };
        };
        if (custom?.foodTables && auth?.aws_region)
            return createDynamoBackend(custom.foodTables, auth.aws_region);
        return new UnconnectedBackend();
    },
});
