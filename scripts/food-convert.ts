// Converts the old food dashboard's JSON files into rows for the DynamoDB tables.
//
//   npm run food:convert -- <path to the old repo> [output file]
//
// The output holds each table's rows (src/app/food/data/tables.ts). Local mode loads it from
// public/food-local/tables.json (the default output, never committed). Online, the same file is
// chosen under "Load data file" on the empty recipes page.
//
// This is the only place that reads the old shapes. What changes on the way:
//   - Past dated meals are marked cooked, keeping their ratings, so ratings and "Last made"
//     survive.
//   - The On hand list carries over as starting stock. Its amounts were projections, so
//     correct them by hand at the first shop.
//   - Legacy plan entries (weekday names) and the registry's old `buyUnit` are normalized.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Row, TableRows, toRow, withListFacts } from '../src/app/food/data/tables';
import { addDays, cycleStart, isISODate, today, weekStart } from '../src/app/food/lib/dates';
import { normalizeIngredient } from '../src/app/food/lib/ingredients';
import {
    DayOverride,
    IngredientInfo,
    ItemKind,
    Meal,
    Recipe,
    Recommendation,
    Settings,
    StockItem,
    sortKey,
} from '../src/app/food/lib/model';
import { normalizeSettings } from '../src/app/food/lib/settings';

const [source, output = 'public/food-local/tables.json'] = process.argv.slice(2);
if (!source || !existsSync(join(source, 'recipes'))) {
    console.error('Usage: npm run food:convert -- <path to the old repo> [output file]');
    process.exit(1);
}

const read = <T>(file: string, fallback: T): T => {
    const path = join(source, file);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
};

const rowsByTable: TableRows = {};
const add = (kind: ItemKind, id: string, contents: object): void => {
    const { table, row } = toRow(sortKey(kind, id), 1, { ...contents });
    (rowsByTable[table] ??= []).push(row);
};

// Recipes and the ingredient registry keep their shape.
const recipeFiles = readdirSync(join(source, 'recipes')).filter((f) => f.endsWith('.json'));
for (const file of recipeFiles) {
    const recipe = read<Recipe>(join('recipes', file), null!);
    add('recipe', recipe.id, withListFacts({ ...recipe }));
}

const registry = read<{ ingredients: Record<string, IngredientInfo & { buyUnit?: string }> }>(
    'data/ingredients.json',
    { ingredients: {} },
);
const ingredients = Object.fromEntries(
    Object.entries(registry.ingredients).map(([id, info]) => [id, normalizeIngredient(info)]),
);

// On hand becomes each ingredient's starting stock.
const inventory = read<{ items?: Omit<StockItem, 'id'>[] }>('data/inventory.json', {});
for (const { ingredientId, ...entry } of inventory.items ?? []) {
    // Something on hand that was never registered gets registered, so it isn't lost.
    const info = (ingredients[ingredientId] ??= { name: ingredientId.replace(/-/g, ' ') });
    info.stock = [...(info.stock ?? []), { ...entry, id: randomUUID() }];
}
for (const [id, info] of Object.entries(ingredients)) add('ingredient', id, info);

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

    // A past dated meal counts as cooked.
    const isCooked = !!meal.recipeId && !!date && date < now;
    const hasRatings = !!ratings && Object.keys(ratings).length > 0;
    if (isCooked) cookedCount++;
    add('meal', meal.id, {
        ...meal,
        ...(isCooked ? { cookedOn: date } : {}),
        ...(isCooked && hasRatings ? { ratings } : {}),
        ...(isCooked && ratingNote ? { ratingNote } : {}),
    });
}
for (const [date, override] of Object.entries(plan.days ?? {})) add('day', date, override);
for (const [cycle, rec] of Object.entries(plan.recommendations ?? {}))
    add('suggestion', cycleStart(anchor, cycle), rec);

const target = resolve(output);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify(rowsByTable, null, 2) + '\n');

console.log(`Wrote ${target}`);
for (const [table, rows] of Object.entries(rowsByTable) as [string, Row[]][]) {
    const bytes = Buffer.byteLength(JSON.stringify(rows));
    console.log(`  ${table}: ${rows.length} rows, ${Math.ceil(bytes / 1024)} KB`);
}
console.log(`  ${cookedCount} meals marked cooked`);
