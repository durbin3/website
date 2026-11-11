import { defineAuth } from '@aws-amplify/backend';

// Email + password only. No second factor and no SMS (FOOD_DASHBOARD_PLAN.md, "Auth guardrails").
export const auth = defineAuth({
    loginWith: {
        email: true,
    },
});
