import {
    DeleteCommand,
    GetCommand,
    PutCommand,
    QueryCommand,
    ScanCommand,
    TransactWriteCommand,
    UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { ConflictError, DynamoBackend, Sender } from './backend';

/** Records what was sent and answers from a queue of replies (an Error is thrown). */
class FakeClient implements Sender {
    sent: any[] = [];
    replies: unknown[] = [];
    async send(command: object): Promise<any> {
        this.sent.push(command);
        const reply = this.replies.shift() ?? {};
        if (reply instanceof Error) throw reply;
        return reply;
    }
}

const awsError = (name: string, extra: object = {}): Error =>
    Object.assign(new Error(name), { name, ...extra });

describe('DynamoBackend', () => {
    let client: FakeClient;
    let backend: DynamoBackend;

    beforeEach(() => {
        client = new FakeClient();
        backend = new DynamoBackend(client, {
            recipes: 'Recipes',
            ingredients: 'Ingredients',
            meals: 'Meals',
            grocery: 'Grocery',
            settings: 'Settings',
        });
    });

    it('loads every page of a table', async () => {
        client.replies = [
            { Items: [{ id: 'egg', v: 1, name: 'egg' }], LastEvaluatedKey: { id: 'egg' } },
            { Items: [{ id: 'rice', v: 3, name: 'rice' }] },
        ];
        expect(await backend.loadTable('ingredients')).toEqual([
            { sk: 'ingredient#egg', v: 1, data: { name: 'egg' } },
            { sk: 'ingredient#rice', v: 3, data: { name: 'rice' } },
        ]);
        const [first, second] = client.sent;
        expect(first).toBeInstanceOf(ScanCommand);
        expect(first.input.TableName).toBe('Ingredients');
        expect(second.input.ExclusiveStartKey).toEqual({ id: 'egg' });
    });

    it('asks for only the named fields, always with the key and version', async () => {
        await backend.loadTable('recipes', ['name', 'source']);
        const { ProjectionExpression, ExpressionAttributeNames } = client.sent[0].input;
        expect(ProjectionExpression).toBe('#f0, #f1, #f2, #f3');
        expect(Object.values(ExpressionAttributeNames)).toEqual(['id', 'v', 'name', 'source']);
    });

    it('loads one trip’s grocery rows, and one item', async () => {
        client.replies = [
            { Items: [{ trip: '2026-12-28', line: 'tick#spinach', v: 1, amount: '1 bag' }] },
            { Item: { id: 'soup', v: 2, name: 'Soup' } },
            {},
        ];
        expect(await backend.loadTrip('2026-12-28')).toEqual([
            {
                sk: 'tick#2026-12-28#spinach',
                v: 1,
                data: { cycle: '2026-12-28', line: 'spinach', amount: '1 bag' },
            },
        ]);
        expect(await backend.loadItem('recipe#soup')).toEqual({
            sk: 'recipe#soup',
            v: 2,
            data: { id: 'soup', name: 'Soup' },
        });
        expect(await backend.loadItem('recipe#gone')).toBeNull();
        expect(client.sent[0]).toBeInstanceOf(QueryCommand);
        expect(client.sent[1]).toBeInstanceOf(GetCommand);
        expect(client.sent[1].input.Key).toEqual({ id: 'soup' });
    });

    it('creates an item only if it does not exist yet, leaving out blank fields', async () => {
        await backend.write([
            {
                sk: 'meal#m',
                expect: null,
                set: { id: 'm', recipeId: 'soup', date: null, sides: [], scale: 1 },
            },
        ]);
        const [command] = client.sent;
        expect(command).toBeInstanceOf(PutCommand);
        expect(command.input.Item).toEqual({ id: 'm', recipeId: 'soup', scale: 1, v: 1 });
        expect(command.input.ConditionExpression).toBe('attribute_not_exists(id)');
    });

    it('updates only the changed fields, and only from the version they were based on', async () => {
        await backend.write([
            {
                sk: 'recipe#soup',
                expect: 4,
                set: { name: 'Stew', notes: '' },
                remove: ['trueServings'],
            },
        ]);
        const { input } = client.sent[0];
        expect(client.sent[0]).toBeInstanceOf(UpdateCommand);
        expect(input.UpdateExpression).toBe('SET v = :next, #f0 = :f0 REMOVE #f1, #f2');
        expect(input.ExpressionAttributeNames).toEqual({
            '#f0': 'name',
            '#f1': 'trueServings',
            '#f2': 'notes',
        });
        expect(input.ExpressionAttributeValues).toEqual({
            ':f0': 'Stew',
            ':next': 5,
            ':expect': 4,
        });
        expect(input.ConditionExpression).toBe('v = :expect');
    });

    it('several writes go in one transaction', async () => {
        await backend.write([
            { sk: 'meal#m', expect: 1, set: null },
            {
                sk: 'extra#2026-12-28#x',
                expect: null,
                set: { id: 'x', cycle: '2026-12-28', name: 'Foil' },
            },
        ]);
        expect(client.sent[0]).toBeInstanceOf(TransactWriteCommand);
        const [first, second] = client.sent[0].input.TransactItems;
        expect(first.Delete.Key).toEqual({ id: 'm' });
        expect(second.Put.Item).toEqual({
            trip: '2026-12-28',
            line: 'extra#x',
            name: 'Foil',
            v: 1,
        });

        await backend.write([{ sk: 'meal#m', expect: 1, set: null }]);
        expect(client.sent[1]).toBeInstanceOf(DeleteCommand);
    });

    it('a refused version check is a conflict; running out of capacity is not', async () => {
        const write = () => backend.write([{ sk: 'meal#m', expect: 1, set: null }]);
        const cancelled = (Code: string) =>
            awsError('TransactionCanceledException', {
                CancellationReasons: [{ Code: 'None' }, { Code }],
            });
        client.replies = [
            awsError('ConditionalCheckFailedException'),
            cancelled('ConditionalCheckFailed'),
            cancelled('TransactionConflict'),
            cancelled('ProvisionedThroughputExceeded'),
            awsError('ProvisionedThroughputExceededException'),
            awsError('AccessDeniedException'),
        ];
        await expectAsync(write()).toBeRejectedWithError(ConflictError);
        await expectAsync(write()).toBeRejectedWithError(ConflictError);
        await expectAsync(write()).toBeRejectedWithError(ConflictError);
        await expectAsync(write()).toBeRejectedWithError(/busy/);
        await expectAsync(write()).toBeRejectedWithError(/busy/);
        await expectAsync(write()).toBeRejectedWithError('AccessDeniedException');
    });
});
