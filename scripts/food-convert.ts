// Converts the old food dashboard's JSON files into table items.
//
//   npm run food:convert -- <path to the old repo> [output file]
//
// The output is a JSON array of { sk, v, data } items in the data model of
// src/app/food/lib/model.ts. Local mode loads it from public/food-local/items.json (the
// default output, never committed); the same file is what gets written to DynamoDB at cutover.
//
// This is the only place that reads the old shapes. What changes on the way:
//   - Past dated meals become cooked history, carrying their ratings, so ratings and
//     "Last made" survive. The meal stays on the plan, marked cooked.
//   - The On hand list carries over as starting stock. Its amounts were projections, so
//     correct them by hand at the first shop.
//   - Legacy plan entries (weekday names) and the registry's old `buyUnit` are normalized.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { addDays, cycleStart, isISODate, today, weekStart } from '../src/app/food/lib/dates';
import { normalizeIngredient } from '../src/app/food/lib/ingredients';
import {
    Cooked,
    DayOverride,
    IngredientInfo,
    ItemKind,
    Meal,
    Recipe,
    Recommendation,
    Settings,
    Shop,
    StockItem,
    StoredItem,
    sortKey,
} from '../src/app/food/lib/model';
import { normalizeSettings } from '../src/app/food/lib/settings';

const [source, output = 'public/food-local/items.json'] = process.argv.slice(2);
if (!source || !existsSync(join(source, 'recipes'))) {
    console.error('Usage: npm run food:convert -- <path to the old repo> [output file]');
    process.exit(1);
}

const read = <T>(file: string, fallback: T): T => {
    const path = join(source, file);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
};

const items: StoredItem[] = [];
const add = (kind: ItemKind, id: string, data: unknown) =>
    items.push({ sk: sortKey(kind, id), v: 1, data });

// Recipes and the ingredient registry keep their shape.
const recipeFiles = readdirSync(join(source, 'recipes')).filter((f) => f.endsWith('.json'));
for (const file of recipeFiles) {
    const recipe = read<Recipe>(join('recipes', file), null!);
    add('recipe', recipe.id, {
        ...recipe,
        ingredients: recipe.ingredients.map((i) => ({ ...i, group: i.group ?? '' })),
    });
}

const registry = read<{ ingredients: Record<string, IngredientInfo & { buyUnit?: string }> }>(
    'data/ingredients.json',
    { ingredients: {} },
);
for (const [id, info] of Object.entries(registry.ingredients))
    add('ingredient', id, normalizeIngredient(info));

const settings = normalizeSettings(read<Partial<Settings>>('data/settings.json', {}));
add('settings', '', settings);

// The plan: meals, per-date changes, and saved suggestions.
interface OldMeal extends Omit<Meal, 'cycle' | 'date'> {
    cycle?: string;
    date?: string | null;
    /** Legacy: a weekday name, meaning that day of the current week. */
    day?: string;
    ratings?: Record<string, number>;
    ratingNote?: string;
}
const plan = read<{
    meals?: OldMeal[];
    entries?: OldMeal[];
    days?: Record<string, DayOverride>;
    recommendations?: Record<string, Recommendation>;
}>('data/plan.json', {});
const LEGACY_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const now = today();
const anchor = settings.cycleStart;
let cookedCount = 0;

for (const old of plan.meals ?? plan.entries ?? []) {
    const { day, ratings, ratingNote, leftovers, ...rest } = old;
    const legacy = LEGACY_DAYS.indexOf(day ?? '');
    const rawDate = 'date' in old ? old.date : legacy >= 0 ? addDays(weekStart(), legacy) : null;
    const date = isISODate(rawDate) ? rawDate : null;
    // A dated meal's cycle always follows its date; an undated one snaps to a cycle start.
    const cycle = date
        ? cycleStart(anchor, date)
        : isISODate(old.cycle)
          ? cycleStart(anchor, old.cycle)
          : cycleStart(anchor);
    const kept =
        date && Array.isArray(leftovers)
            ? leftovers.filter((d) => isISODate(d) && d > date).sort()
            : [];
    const meal: Meal = {
        ...rest,
        id: old.id ?? randomUUID(),
        cycle,
        date,
        scale: Number(old.scale) > 0 ? Number(old.scale) : 1,
        ...(kept.length ? { leftovers: kept } : {}),
    };

    // A past dated meal counts as cooked. It took nothing from stock, so there is nothing to undo.
    if (meal.recipeId && date && date < now) {
        const cooked: Cooked = {
            id: meal.id,
            recipeId: meal.recipeId,
            date,
            scale: meal.scale,
            ...(meal.sides?.length ? { sides: meal.sides } : {}),
            mealId: meal.id,
            ...(ratings && Object.keys(ratings).length ? { ratings } : {}),
            ...(ratingNote ? { ratingNote } : {}),
        };
        add('cooked', cooked.id, cooked);
        meal.cookedId = cooked.id;
        cookedCount++;
    }
    add('meal', meal.id, meal);
}
for (const [date, override] of Object.entries(plan.days ?? {})) add('day', date, override);
for (const [cycle, rec] of Object.entries(plan.recommendations ?? {}))
    add('suggestion', cycleStart(anchor, cycle), rec);

// On hand becomes starting stock; trips already marked done stay done.
const inventory = read<{ items?: Omit<StockItem, 'id'>[]; shopped?: string[] }>(
    'data/inventory.json',
    {},
);
for (const entry of inventory.items ?? []) {
    const id = randomUUID();
    add('stock', id, { ...entry, id });
}
for (const cycle of inventory.shopped ?? []) {
    const shop: Shop = { id: cycle, cycle, date: addDays(cycle, -1), stockChanges: [] };
    add('shop', shop.id, shop);
}

const target = resolve(output);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(items, null, 2) + '\n');

const count = (kind: ItemKind) =>
    items.filter((i) => i.sk === kind || i.sk.startsWith(`${kind}#`)).length;
const sizes = items.map((i) => Buffer.byteLength(JSON.stringify(i)));
console.log(`Wrote ${items.length} items to ${target}`);
console.log(
    `  ${count('recipe')} recipes, ${count('ingredient')} ingredients, ${count('meal')} meals (${cookedCount} already cooked), ` +
        `${count('stock')} stock items, ${count('day')} day changes, ${count('shop')} trips`,
);
console.log(
    `  ${(sizes.reduce((a, b) => a + b, 0) / 1024).toFixed(0)} KB in all; largest item ${(Math.max(...sizes) / 1024).toFixed(1)} KB`,
);
