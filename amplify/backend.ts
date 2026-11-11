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

// --- The one table -----------------------------------------------------------------------
// Fixed provisioned capacity with no auto scaling is the hard cap on cost and write rate.
// All tables that exist at once (live 10 + develop 5 + one sandbox 5) must stay within
// DynamoDB's free 25 read / 25 write units.
const capacity = live ? 10 : 5;

const dataStack = backend.createStack('FoodData');
const table = new Table(dataStack, 'FoodTable', {
    // One partition holds the whole household, so a single Query loads everything.
    // `sk` is "<item type>#<id>".
    partitionKey: { name: 'pk', type: AttributeType.STRING },
    sortKey: { name: 'sk', type: AttributeType.STRING },
    billingMode: BillingMode.PROVISIONED,
    readCapacity: capacity,
    writeCapacity: capacity,
    // The live table survives a bad deploy and can be restored to any second of the last
    // 35 days. Test tables are deleted with their stack so they stop counting toward the
    // free capacity.
    deletionProtection: live,
    pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: live },
    removalPolicy: live ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
});

// Signed-in users can read and write items in this table and nothing else: no table
// deletion, no capacity changes, no scans. Transactions are authorized through these same
// item actions plus ConditionCheckItem.
backend.auth.resources.authenticatedUserIamRole.addToPrincipalPolicy(
    new PolicyStatement({
        actions: [
            'dynamodb:GetItem',
            'dynamodb:Query',
            'dynamodb:PutItem',
            'dynamodb:UpdateItem',
            'dynamodb:DeleteItem',
            'dynamodb:ConditionCheckItem',
        ],
        resources: [table.tableArn],
    }),
);

backend.addOutput({
    custom: {
        foodTable: table.tableName,
        // amplify.yml compares this with a hash of the amplify/ folder and skips the
        // backend deploy when they match.
        backendHash: process.env['BACKEND_HASH'] ?? 'local',
    },
});
