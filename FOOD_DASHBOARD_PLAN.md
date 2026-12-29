# Food Dashboard: Hosting Plan

Plan for moving the food dashboard into this site. Written 9 Nov 2026, decisions settled 11 Nov 2026.

- `HANDOFF.md` (same folder) describes the existing app: its data, rules and screens. This plan says how to host it and what changes.
- Where this plan and `HANDOFF.md` disagree, this plan wins. The main differences are in "Changes from the current design".
- The existing React app, its `src/lib` rules and tests, and its data files live in a separate repo, not here.

## Summary

Host the dashboard as a login-gated, lazy-loaded section of the existing Angular site at `/food`, with Cognito for sign-in and five DynamoDB tables that the browser reads and writes directly.

- **Cost:** $0 for the database inside DynamoDB's permanent free allowance, plus about 3 cents a year for optional point-in-time recovery. Extra Amplify build minutes are avoided by skipping the backend step on pushes that do not touch it.
- **Work:** about 70% of the effort is rebuilding the screens in Angular, each with a phone layout. The rules in `src/lib` carry over, and the JSON files convert once into table rows.
- **Safety:** nobody can create an account, guests get no AWS permissions, and the tables' fixed capacity is a hard limit on both write rate and cost.
- **Later:** the Google Calendar sync is the last stage, built only after everything else works.

All prices and allowances here are approximate, from memory, not looked up. Stage 0 checks them against the real bill.

## Decisions

Settled on 11 Nov 2026:

- **Route:** `/food` on the main domain.
- **Branches:** `master` holds the real data; `develop` is a test copy with its own accounts and small tables.
- **Sign-in:** no second factor, and refresh tokens at Cognito's 10-year maximum. A lost device stays signed in until that account is signed out from the Cognito console.
- **Storage:** DynamoDB, five tables, called directly from the browser. No API of our own, no S3. See "Storage layout".
- **Grocery ticks:** shared, stored in the Grocery table.
- **Design changes:** all seven in "Changes from the current design" are included.
- **Calendar:** last stage, after everything else is in daily use.
- **Framework:** rewrite in Angular inside this site, not the React app on a subdomain.

Still open: the three default rules at the end of "Changes from the current design".

## Effort

The port is a medium-sized project whose bulk is user interface, not infrastructure. The handoff spec is detailed enough to build from without the React code.

| Area | What it takes | Size |
| --- | --- | --- |
| Rules in `src/lib` | Copy the folder and its 10 test files, then rewrite the grocery-needs and shopping rules and their tests for the new inventory model. Drop `route.js`; the Angular router replaces it. | Small to medium |
| Logic the Vite server runs today | Name linking, ingredient merge and the load normalizers move into the browser. | Small to medium |
| Backend | Auth and five table definitions, an `amplify.yml`, and a few console steps. | Small |
| Data conversion | One script that turns the JSON files into table rows in the new data model. | Small |
| Data layer | A service that replaces `/api` with DynamoDB calls: loading per screen, per-row saves with conflict checks, transactions for saves that touch several rows. | Medium |
| Recipes library and recipe view | Filters in the URL, sortable table, click-to-convert amounts, ratings. | Medium |
| Recipe editor | Original and modified rows, groups, step uses, unsaved-changes guard. | Large |
| Meal plan | Calendar, drag and drop, meal panel, saved suggestions, leftovers, plus a separate phone layout. | Largest |
| Grocery list and On hand | Ticks, free-form items, Done shopping, inline amount edits. | Medium |
| Ingredients and Settings | List and panel, merge with Undo, conversions, usual week. | Medium |
| Import and upkeep | Repoint the import skill at the tables, add a backup command. | Small |
| Calendar sync (last) | The diff logic exists. It needs a Lambda wrapper and a stored key. | Small to medium |

How it fits the site as it stands:

- The site already uses lazy standalone routes with zoneless change detection, so the dashboard is one more lazy entry in `src/app/app.routes.ts` at `/food`, left out of the `pages` nav list.
- The Amplify and AWS libraries load only inside that lazy chunk, so the public pages do not grow.
- The dashboard's color tokens (HANDOFF section 12) differ from the site theme, so they are scoped to the dashboard's own shell.
- Angular CDK drag and drop works on touch, which removes the handoff's "no drag on phones" limit.

An estimate, not a measurement: four to six weeks of evenings by hand. With Claude Code writing screens against the handoff, the code goes much faster and the owner's time shifts to checking each screen on a phone.

## Architecture

There is no API server of our own: the browser signs in with Cognito, receives short-lived AWS credentials, and calls DynamoDB directly through the AWS SDK.

```mermaid
flowchart LR
    hosting["Amplify Hosting (existing)<br/>serves the static site"] -->|serves| browser
    browser["Dashboard in the browser<br/>lazy Angular route /food<br/>rules from src/lib run here<br/>ordered, version-checked saves"]
    laptop["Laptop: recipe import<br/>writes new recipes to the tables"]

    subgraph aws["AWS backend, defined in amplify/"]
        cognito["Cognito<br/>two accounts, sign-up off<br/>issues short-lived AWS keys"]
        table["Five DynamoDB tables<br/>recipes, ingredients, meals,<br/>grocery, settings<br/>fixed capacity caps writes"]
        lambda["Last stage: calendar sync<br/>Lambda, runs on plan saves<br/>key from Parameter Store"]
    end

    browser -->|sign in| cognito
    browser -->|rows| table
    laptop -->|write| table
    table --> lambda
    lambda -->|events| gcal["Google Calendar<br/>shared with the household"]
```

None of our own code runs in AWS until the calendar stage. Everything the Vite server does today (name linking, merge, normalizing old data) runs in the browser instead.

- **Amplify Gen 2** is the glue: an `amplify/` folder of TypeScript in this repo defines Cognito and the tables, and the existing Amplify build deploys it.
- **Five tables,** each screen loading only what it shows. See "Storage layout".
- **Saves are per row and carry a version number.** If the other person changed that row first, DynamoDB refuses the write. The client reloads the row, reapplies the change and retries.
- **Recipe delete** goes through as one all-or-nothing transaction. So does a merge.

## Storage layout

Agreed with Eric on 29 Dec 2026 and built the same day. Tested locally; not yet run against AWS.

Five ordinary tables. Each screen loads only what it shows. Nothing is stored in the browser between visits.

### The tables

| Table | One row is | Key | Holds |
| --- | --- | --- | --- |
| Recipes | a recipe | `id` | Details, ingredient lines (ingredient id, amount, unit, note), steps, notes |
| Ingredients | an ingredient | `id` | Name, aisle, shelf life, conversions, what is on hand |
| Meals | a dinner | `id` | Recipe, date, scale, sides, leftovers, whether it was cooked, ratings |
| Grocery | a tick or a hand-typed item | `trip` and `line` | Only those. The rest of the list is worked out from the planned meals and what is on hand |
| Settings | the household, or one trip's saved day suggestions | `id` | Usual week, preferences, changes to single dates |

Each row also has a version number, `v`. A save says which version it started from, and DynamoDB refuses it if someone else saved first. The app then reloads that row, reapplies the change and tries again.

Empty fields are left out of a row and filled in on load.

### What each screen loads

| Screen | Loads |
| --- | --- |
| Recipe list | The recipe list (below), ingredients, meals, settings |
| Recipe page | That recipe and its paired sides in full, the recipe list, ingredients, meals, settings |
| Recipe editor | That recipe in full, all recipes without their steps, ingredients, meals, settings |
| Meal plan | All recipes without their steps, ingredients, meals, settings |
| Grocery list | The planned recipes, ingredients, meals, that trip's grocery rows, settings |
| On hand | Ingredients |
| Ingredients | Ingredients, all recipes without their steps |
| Settings | Settings, meals |

- **Moving between screens** reuses what is already loaded.
- **Coming back to the tab** reloads only what the current screen uses.
- **The meal plan needs every recipe's amounts,** because suggestions work out what each recipe would add to the shopping.
- **The recipe list** is what the list page shows: name, source, kind, effort, times, servings, tags, pairings and notes. It leaves out the ingredient amounts and the steps.
- **Two small summaries on each recipe,** `lineFacts` and `stepCount`, are worked out whenever a recipe is saved. They let the list search by ingredient and flag problems without loading the amounts or steps.
- **Saves write only the fields that changed.** The app often holds a recipe without its steps, so writing back the whole row would erase them.

### Size as the library grows

Measured on the converted data (29 recipes, 109 ingredients, 11 meals) and projected from the averages. A read unit is 8 KB read at DynamoDB's default consistency.

| | 29 recipes | 150 recipes | 500 recipes |
| --- | --- | --- | --- |
| Recipe list, download | about 12 KB | about 60 KB | about 205 KB |
| Recipes with amounts (meal plan), download | 43 KB | about 220 KB | about 740 KB |
| Either one, read units | 7 | about 32 | about 104 |

DynamoDB charges for the whole row even when only some fields are requested, so leaving them out saves download time, not read units.

The other four tables are small, so they are read at DynamoDB's stronger consistency, which costs double.

A year of dinners (260) adds about 56 KB of download and 4 read units.

### Capacity

The free allowance is 25 read and 25 write units across all tables, live and test.

| Table | Live read | Live write | Test read | Test write |
| --- | --- | --- | --- | --- |
| Recipes | 8 | 4 | 1 | 1 |
| Ingredients | 4 | 6 | 1 | 1 |
| Meals | 4 | 4 | 1 | 1 |
| Grocery | 2 | 4 | 1 | 1 |
| Settings | 1 | 1 | 1 | 1 |
| Total | 19 | 19 | 5 | 5 |

- DynamoDB saves up to 5 minutes of unused capacity. For Recipes that is 2,400 read units, about 23 loads of a 500-recipe list in a row.
- This leaves no room for a personal cloud copy (`npx ampx sandbox`) while both sets exist. Local mode covers development.

### Meals and history

A planned dinner and the record that it was cooked become one row. Marking it cooked records the date on that row.

The history is read today, so it can't be write-only. It supplies "Last made", the ratings, and the rule that holds back recently made meals from suggestions.

- **Clearing the plan** removes only the dinners that weren't cooked.
- **Something cooked without being planned** is a row marked `isUnplanned`, which never shows on the plan.
- **Undo right after marking a meal cooked** puts the ingredients back, as now.
- **Un-marking it later** no longer puts them back; On hand is corrected by hand. Keeping the amounts for this would make a year of meals several times larger, and it is already refused once On hand has changed.
- **A dated meal's shopping cycle** is worked out from its date, whatever is stored. Changing the last shopping trip then rewrites only meals without a day.

### On hand

On hand is a short list on the ingredient, because one ingredient can be in two places:

```json
{
  "id": "pork-chop",
  "name": "pork chop",
  "section": "meat",
  "shelfLifeDays": 3,
  "stock": [
    { "id": "a1", "qty": "3", "location": "freezer", "added": "2026-11-01" },
    { "id": "a2", "qty": "2", "location": "fridge", "added": "2026-11-01" }
  ]
}
```

- "Days left" counts from `added`.
- Undo compares only `stock`, so editing an ingredient's aisle doesn't block it.
- Deleting an ingredient deletes what is on hand of it. Undo brings back both.

### Saves that touch several rows

DynamoDB can save up to 100 rows as all-or-nothing, across tables. Cooking, "Done shopping", deleting a recipe and merging ingredients use that. Two can go past 100:

- **A "Done shopping" that is too long for one save** saves the on-hand amounts first, then clears the ticks.
- **Merging an ingredient used in nearly 100 recipes** is refused with a message, and nothing changes. Salt is in 18 of 29 recipes today, so this is some way off. The fix then is to update the recipes in batches and delete the old ingredient last.

The old record of each shopping trip (`shop`) is gone. Nothing read it.

### Loading the data

`npm run food:convert -- <path to the old repo>` writes `public/food-local/tables.json`, which is never committed. Local mode starts from it. Online, the empty recipes page offers "Load data file", which saves the file's rows through the signed-in account. If it stops partway, run it again: rows already there are skipped.

### Done when

- Each screen loads only what the table above lists.
- Rating or merging from a screen that never loaded the steps leaves the steps intact.
- Two devices editing the same row lose nothing.
- With 500 made-up recipes, the list and meal plan feel quick on a phone.
- Merging an ingredient used by 300 recipes works, and so does finishing an interrupted merge.

## Cost

The database costs $0 while the tables' provisioned capacity stays inside DynamoDB's permanent free allowance of 25 read units and 25 write units.

| Service | Used for | Free allowance | Expected cost per year (USD) |
| --- | --- | --- | --- |
| DynamoDB capacity | Live tables at 19 read and 19 write units in total; test tables at 5 and 5 | 25 read and 25 write units, permanent | 0 |
| DynamoDB storage | A few MB of items | 25 GB, permanent | 0 |
| Point-in-time recovery | Restore points for the last 35 days | None | About 0.03 |
| Cognito | Two accounts | 10,000 monthly users, permanent | 0 |
| AWS Budgets | Bill alerts | Free | 0 |
| Amplify build minutes | Backend deploy, only when `amplify/` changes | None on an older account | Under 0.50 |
| Lambda and Parameter Store | Calendar stage only | Permanent allowances | 0 |

### What a capacity unit is

A unit is a rate per second, not a count of calls per month, so 25 units is far more than two people can use.

- **1 write unit** is one write per second of an item up to 1 KB. A 4 KB recipe costs 4 units. Writes inside a transaction cost double.
- **1 read unit** is 8 KB read per second at the default consistency. Reading many rows at once is charged on their total size, not per row or per call.
- **Unused capacity is banked for 5 minutes.** A table set to 8 units can absorb a burst of 2,400 units, then refills at 8 a second.
- **Past the limit, requests are refused, not billed.** The SDK waits and retries, so a brief overrun shows as a slower save.

| Action | Data touched | Units used |
| --- | --- | --- |
| Rate or move a meal | Under 1 KB | 1 write |
| Save a recipe | About 4 KB | 4 write |
| Merge an ingredient used by 20 recipes | About 35 KB | About 40 write, from the bank |
| Load the recipe list | About 255 KB | About 32 read, from the bank |

Ten write units sustained is 864,000 one-KB writes a day. The sizes above assume about 150 recipes and are estimates; the conversion in stage 3 gives real numbers.

Keep out, because they add fixed fees or remove the cap: on-demand capacity mode, auto scaling, Secrets Manager, WAF, NAT gateways, and SMS sign-in codes.

## Auth guardrails

The rule is that only the two accounts can obtain AWS credentials, and those credentials can touch only the dashboard's five tables.

| Guardrail | What it stops |
| --- | --- |
| Self sign-up off; two accounts created by hand | Strangers registering through the public login form |
| Guest identities off in the identity pool | Anyone getting AWS credentials without signing in |
| Signed-in role limited to reading and writing rows in the five tables | Deleting a table, raising its capacity, or touching anything else in the account |
| Deletion protection on the live tables | A bad deploy removing the data |
| Refresh tokens at the 10-year maximum | Repeated logins; each device signs in once |
| Long random passwords in a password manager; no second factor | Password guessing, on top of Cognito's own lockout |
| No SMS codes | SMS charges and SIM-swap risk |
| Calendar stage: Lambda gets read-only access to the tables, and the Google key sits in Parameter Store | A sync bug changing data, or the key leaking through the repo or the browser |

What remains after these:

- **A lost or stolen unlocked device.** Sign that account out everywhere from the Cognito console, which revokes its refresh tokens.
- **Script injection on the site.** Sign-in tokens live in browser storage, so the site must not load third-party scripts on dashboard pages.
- **A wrong or malicious write.** Point-in-time recovery restores a table as it was at any second in the last 35 days. It restores into a new table, from which the lost items are copied back.

## Cost guardrails

The tables' fixed capacity is a hard cap on database cost and write rate; the other layers cover everything around it.

- **Fixed provisioned capacity, no auto scaling.** Requests past the limit are refused instead of billed, which is the write limiter.
- **Capacity total stays at or under 25 and 25.** The live and test tables together must fit the free allowance; "Storage layout" records each table's numbers.
- **No public endpoint that costs money.** There is no API of our own. Unsigned requests to DynamoDB and Cognito are rejected before they do billable work.
- **Client write limits.** The save queue sends one write per item at a time and merges pending saves, so our own bug cannot exhaust a table's capacity for the other person.
- **Cheap reads by design.** Each screen loads only what it shows and refreshes on tab focus, with no polling timer.
- **Budget alert.** A monthly AWS Budget of $1 with email alerts at 50% and 100%, as a backstop for anything outside the tables.
- **Cost Anomaly Detection.** Free, and it emails on unusual spend in any service.
- **Build minutes.** The backend deploy runs only when `amplify/` changes.

## Stages

Eight stages, with the calendar last. The hosted version becomes useful for reading recipes and plans before the heavy editing screens exist, and the local app stays the only writer until the cutover in stage 4.

1. **Stage 0: Account prep.** (Owner, in the AWS console.)
   - Create the budget alert and turn on Cost Anomaly Detection.
   - Record the current monthly bill and a typical build time as the baseline.
   - Done when: alerts are confirmed by email and the baseline is written down.
2. **Stage 1: Backend skeleton.**
   - Add the `amplify/` folder: auth, the five tables with fixed capacity, deletion protection and point-in-time recovery, and the sign-up, token and guest overrides.
   - Add `amplify.yml` with a backend step that is skipped when `amplify/` is unchanged.
   - Give the Amplify app a deploy role, then create the two accounts.
   - Done when: a signed-in test can write and read an item, the same request without sign-in is denied, and a deliberate burst past capacity is refused.
3. **Stage 2: Dashboard shell in the site.**
   - Lazy route, sign-in screen, route guard, sign-out, scoped color tokens, toasts.
   - Navigation designed for a phone first, then widened for a laptop.
   - Done when: both people can sign in on a phone and the public pages' bundle size is unchanged.
4. **Stage 3: Data model, conversion and data layer.**
   - Write the item layout, including the data-model changes listed below.
   - Write the conversion script and load a copy of the current data into the test tables.
   - Copy `src/lib` and its tests; move name linking, merge and the normalizers client-side.
   - Build the store service: loading per screen, per-row saves with version checks, transactions, the save queue.
   - Done when: all `src/lib` tests pass and two browsers editing the same item cannot lose each other's change.
5. **Stage 4: Daily-use screens.**
   - Recipes library, recipe view, meal plan, grocery list with free-form items, On hand.
   - Each screen ships with its phone layout, not after it.
   - Cut over at the end: final conversion into the live table, local server retired.
   - Done when: one full shopping cycle is planned and shopped from phones only.
6. **Stage 5: Editing screens.**
   - Recipe editor, Ingredients, Settings.
   - Done when: the handoff's acceptance checklist passes except the calendar lines and the rules this plan replaces.
7. **Stage 6: Import and upkeep.**
   - Repoint the import-recipe skill to write to the tables, add a one-command export of the tables to JSON, and write a short recovery note.
   - Done when: a recipe imported on the laptop shows up on a phone, and a deleted item has been restored once as a drill.
8. **Stage 7: Calendar sync (later).**
   - Starts only after stages 0 to 6 are in daily use, and only if it is still wanted.
   - Lambda triggered by plan changes, Google key in Parameter Store, sync status stored as an item the Settings page reads.
   - Done when: a plan change on a phone appears in the shared calendar within a minute.

Stages 4 and 5 are the bulk of the work.

## Changes from the current design

Seven changes from the design in `HANDOFF.md` are in the plan. Five of them change the data model and replace the handoff's grocery-needs and Done-shopping rules (HANDOFF sections 9.1, 9.2, 9.4 and parts of 5.5 and 10.5), so they need a short rules spec before stage 3, and those `src/lib` tests are rewritten.

- **Free-form grocery items.** Add anything to a trip's list by name, such as milk or paper towels, with a store section and a tick like any other line. These are not tied to a recipe or the ingredient registry.
- **Phone layouts for every screen.** The current design assumes a laptop. The grocery list and recipe view are designed for a phone first. On a phone the meal plan becomes a list of days with tap-to-place, in place of the two-week grid with drag and drop.
- **On hand is real stock.** It holds what is in the house now.
  - Shopping adds: "Done shopping" adds the bought amount of every ticked line.
  - Cooking subtracts: marking a meal cooked removes its ingredients at the meal's scale, sides included.
  - Staples stay have-it-or-not, and amounts stay editable by hand to correct drift.
  - The grocery list becomes what the cycle's uncooked meals need, minus stock.
- **Cooked is an explicit action.** A meal on the plan is only a plan. A "Cooked" button on the meal records it, with an Undo that puts the amounts back. A planned day that passes is never assumed cooked.
- **Meal history survives the plan.** A cooked meal keeps its row, date and ratings when it is cleared from the plan. Ratings and "Last made" read cooked meals, so clearing or changing a plan cannot erase them. Rating from a recipe page asks to mark it cooked today instead of silently adding a plan meal.
- **One meaning for a tick, shared.** A tick on the grocery list means "in the cart" and is stored in the Grocery table, so both phones see it. "We already have it" becomes an On hand edit, not a second kind of tick.
- **Undo reverses one change.** Undo applies the opposite change to the same items. If the other person has edited one of them since, it refuses and says so.

Three rules set by default and not yet confirmed by the owner:

- [ ] **Past meals not marked.** They show a "Cooked?" prompt with Cooked and Skipped, and do not affect stock until answered.
- [ ] **Done shopping adds ticked lines only.** Unticked lines stay on the list.
- [ ] **Conversion.** Past dated meals become cooked history, so ratings and "Last made" survive. The current On hand list carries over as starting stock and is corrected by hand at the first shop, since today's amounts are projections.

## Systems to spec

Nine systems need a short written spec before code. The handoff already specifies the screens' behavior, but not their phone layouts.

| System | What the spec must settle | Needed by |
| --- | --- | --- |
| Table layout and access | Item types and keys, the version field, capacity numbers per table, recovery settings, the signed-in role's exact permissions | Stage 1 |
| Auth configuration | Sign-up off, guest access off, token lifetimes, password policy, how to revoke a device | Stage 1 |
| Build and environments | `amplify.yml`, when the backend step runs, which git branches get a backend, local development in local mode | Stage 1 |
| Phone layouts | Navigation, and a phone version of each screen, starting with meal plan and grocery list | Stage 2 |
| Inventory and cooking rules | Stock maths for shopping and cooking, the Cooked action and its Undo, meal history, what the grocery list counts | Stage 3 |
| Concurrency protocol | How a save detects a newer version, how it retries, what the user sees, which operations are transactions | Stage 3 |
| Client data service | Load strategy, save queue, behavior when capacity is exceeded or the phone is offline, refresh on focus | Stage 3 |
| Conversion, backup and import | Conversion script, cutover steps, export command, restore steps, how the import skill writes to the tables | Stages 3, 4 and 6 |
| Calendar function | Trigger, debounce, single-run guarantee, key storage, where sync status is stored | Stage 7 |

Two points need checking early because the design leans on them:

- **Capacity numbers.** The 10 and 10 figures rest on size estimates. The converted data gives the real size of a full load, which sets the read units.
- **SDK size in the browser.** The DynamoDB client adds to the dashboard's lazy chunk. It should be measured in stage 1, though it never touches the public pages.

## Implementation notes for stage 1

These are from memory and unverified. Check each against the current Amplify Gen 2 and CDK docs before relying on it.

- Scaffold with `npm create amplify@latest`; keep `amplify/auth/resource.ts` and `amplify/backend.ts`, and drop the generated data resource (no AppSync).
- Overrides in `backend.ts`, through `backend.auth.resources.cfnResources`:
  - user pool: `adminCreateUserConfig = { allowAdminCreateUserOnly: true }`
  - user pool client: `refreshTokenValidity = 3650` (days)
  - identity pool: `allowUnauthenticatedIdentities = false`
- Define the tables with CDK in a stack from `backend.createStack(...)`: provisioned billing with fixed read and write capacity, no auto scaling, deletion protection, point-in-time recovery, retain on stack removal.
- Grant the tables to `backend.auth.resources.authenticatedUserIamRole` with item-level actions only (get, query, scan, put, update, delete, transact write), and publish the table names with `backend.addOutput`.
- In the browser, take credentials from Amplify's `fetchAuthSession()` and pass them to the AWS SDK DynamoDB document client.
- `amplify.yml` backend step: `npx ampx pipeline-deploy --branch $AWS_BRANCH --app-id $AWS_APP_ID`. When `amplify/` is unchanged, skip it and run `npx ampx generate outputs` instead so the frontend still gets `amplify_outputs.json`.
- Local development uses local mode. A sandbox (`npx ampx sandbox`) would push the tables past the 25 free units while the live and test tables exist.
