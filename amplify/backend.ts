import { defineBackend } from '@aws-amplify/backend';
import { RemovalPolicy } from 'aws-cdk-lib';
import { AttributeType, BillingMode, Table } from 'aws-cdk-lib/aws-dynamodb';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';

// `master` holds the real data. Every other backend (the `develop` branch, a local sandbox)
// is a disposable test copy.
const live = process.env['AWS_BRANCH'] === 'master';

const backend = defineBackend({ auth });

// --- Auth guardrails ---------------------------------------------------------------------
const { cfnUserPool, cfnUserPoolClient, cfnIdentityPool } = backend.auth.resources.cfnResources;

// Nobody can register: the two accounts are created by hand in the Cognito console.
cfnUserPool.addPropertyOverride('AdminCreateUserConfig.AllowAdminCreateUserOnly', true);
// Passwords live in a password manager, so length is free.
cfnUserPool.addPropertyOverride('Policies.PasswordPolicy.MinimumLength', 16);
// Each device signs in once: refresh tokens last Cognito's 10-year maximum.
cfnUserPoolClient.refreshTokenValidity = 3650;
cfnUserPoolClient.addPropertyOverride('TokenValidityUnits.RefreshToken', 'days');
// No AWS credentials without signing in.
cfnIdentityPool.allowUnauthenticatedIdentities = false;

// --- The five tables ---------------------------------------------------------------------
// What each holds is in FOOD_DASHBOARD_PLAN.md, "Storage layout".
// Fixed provisioned capacity with no auto scaling is the hard cap on cost and write rate.
// The live tables (19 read / 19 write) and the test ones (5 / 5) together must stay within
// DynamoDB's free 25 read / 25 write units, so there is no room for a personal sandbox.
const TEST_CAPACITY = { read: 1, write: 1 };

const dataStack = backend.createStack('FoodData');

interface TableDefinition {
    /** The name in AWS, before the suffix that CDK adds. */
    name: string;
    partitionKey: string;
    /** Only for a table with several rows per partition key. */
    sortKey?: string;
    /** Read and write units per second for the live table. */
    liveCapacity: { read: number; write: number };
}

function createTable({ name, partitionKey, sortKey, liveCapacity }: TableDefinition): Table {
    const capacity = live ? liveCapacity : TEST_CAPACITY;
    return new Table(dataStack, name, {
        partitionKey: { name: partitionKey, type: AttributeType.STRING },
        ...(sortKey ? { sortKey: { name: sortKey, type: AttributeType.STRING } } : {}),
        billingMode: BillingMode.PROVISIONED,
        readCapacity: capacity.read,
        writeCapacity: capacity.write,
        // A live table survives a bad deploy and can be restored to any second of the last 35
        // days. Test tables are deleted with their stack so they stop counting toward the free
        // capacity.
        deletionProtection: live,
        pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: live },
        removalPolicy: live ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
    });
}

const tables = {
    recipes: createTable({
        name: 'FoodRecipes',
        partitionKey: 'id',
        liveCapacity: { read: 8, write: 4 },
    }),
    ingredients: createTable({
        name: 'FoodIngredients',
        partitionKey: 'id',
        liveCapacity: { read: 4, write: 6 },
    }),
    meals: createTable({
        name: 'FoodMeals',
        partitionKey: 'id',
        liveCapacity: { read: 4, write: 4 },
    }),
    grocery: createTable({
        name: 'FoodGrocery',
        partitionKey: 'trip',
        sortKey: 'line',
        liveCapacity: { read: 2, write: 4 },
    }),
    settings: createTable({
        name: 'FoodSettings',
        partitionKey: 'id',
        liveCapacity: { read: 1, write: 1 },
    }),
};

// Signed-in users can read and write rows in these tables and nothing else: no table
// deletion, no capacity changes. Transactions are authorized through these same row actions.
backend.auth.resources.authenticatedUserIamRole.addToPrincipalPolicy(
    new PolicyStatement({
        actions: [
            'dynamodb:GetItem',
            'dynamodb:Query',
            'dynamodb:Scan',
            'dynamodb:PutItem',
            'dynamodb:UpdateItem',
            'dynamodb:DeleteItem',
        ],
        resources: Object.values(tables).map((table) => table.tableArn),
    }),
);

backend.addOutput({
    custom: {
        foodTables: Object.fromEntries(
            Object.entries(tables).map(([name, table]) => [name, table.tableName]),
        ),
        // amplify.yml compares this with a hash of the amplify/ folder and skips the
        // backend deploy when they match.
        backendHash: process.env['BACKEND_HASH'] ?? 'local',
    },
});
