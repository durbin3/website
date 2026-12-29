/**
 * How the dashboard's items map to rows in the five DynamoDB tables (FOOD_DASHBOARD_PLAN.md, "Storage layout").
 * The store and the backends share this, so the mapping is written once.
 */
import { IngredientLine, Meal, Recipe, RecipeIngredient } from '../lib/model';
import { summarizeLines } from '../lib/recipe';

export const TABLES = ['recipes', 'ingredients', 'meals', 'grocery', 'settings'] as const;
export type TableName = (typeof TABLES)[number];

/** An item's contents, or some of them, by field name. */
export type Fields = Record<string, unknown>;

/** A table row as DynamoDB holds it: its key, its version `v`, and its fields side by side. */
export type Row = Record<string, unknown>;

/** Every table's rows, as the conversion script writes them and "Load data file" on the recipes page reads them. */
export type TableRows = Partial<Record<TableName, Row[]>>;

/** What the recipe list shows and searches. Leaves out the ingredient amounts and the steps. */
export const RECIPE_LIST_FIELDS = [
    'name',
    'source',
    'category',
    'effort',
    'prepMinutes',
    'cookMinutes',
    'servings',
    'trueServings',
    'tags',
    'pairsWith',
    'notes',
    'lineFacts',
    'stepCount',
] as const;

/** The list's fields plus the ingredient amounts, which meal suggestions need for every recipe. */
export const RECIPE_AMOUNT_FIELDS = [...RECIPE_LIST_FIELDS, 'ingredients'] as const;

const HOUSEHOLD_ROW_ID = 'household';

/**
 * Where an item's row is.
 *
 * @param sk The item's id in the store, such as "recipe#chili" or "tick#2026-12-28#spinach".
 */
export function rowKeyOf(sk: string): { table: TableName; key: Record<string, string> } {
    const [kind, ...idParts] = sk.split('#');
    const id = idParts.join('#');
    switch (kind) {
        case 'recipe':
            return { table: 'recipes', key: { id } };
        case 'ingredient':
            return { table: 'ingredients', key: { id } };
        case 'meal':
            return { table: 'meals', key: { id } };
        case 'tick':
        case 'extra':
            return {
                table: 'grocery',
                key: { trip: idParts[0], line: `${kind}#${idParts.slice(1).join('#')}` },
            };
        case 'settings':
            return { table: 'settings', key: { id: HOUSEHOLD_ROW_ID } };
        case 'day':
        case 'suggestion':
            return { table: 'settings', key: { id: sk } };
        default:
            throw new Error(`Unknown kind of item: ${sk}`);
    }
}

/** The names of a table's key fields. */
export const keyFieldsOf = (table: TableName): string[] =>
    table === 'grocery' ? ['trip', 'line'] : ['id'];

/** The store id of a row: the reverse of `rowKeyOf`. */
function storeIdOf(table: TableName, row: Row): string {
    const id = String(row['id'] ?? '');
    switch (table) {
        case 'recipes':
            return `recipe#${id}`;
        case 'ingredients':
            return `ingredient#${id}`;
        case 'meals':
            return `meal#${id}`;
        case 'grocery': {
            const [kind, ...lineParts] = String(row['line']).split('#');
            return `${kind}#${row['trip']}#${lineParts.join('#')}`;
        }
        case 'settings':
            return id === HOUSEHOLD_ROW_ID ? 'settings' : id;
    }
}

/** Contents that the row's key already says, so they aren't stored a second time. */
function fieldsInKey(sk: string): Fields {
    const [kind, first, ...rest] = sk.split('#');
    switch (kind) {
        case 'recipe':
        case 'meal':
            return { id: first };
        case 'tick':
            return { cycle: first, line: rest.join('#') };
        case 'extra':
            return { cycle: first, id: rest.join('#') };
        default:
            return {};
    }
}

/** Blank text, null and empty lists are stored by leaving the field out. */
const isBlank = (value: unknown): boolean =>
    value == null || value === '' || (Array.isArray(value) && value.length === 0);

const withoutBlanks = (fields: object): Fields =>
    Object.fromEntries(Object.entries(fields).filter(([, value]) => !isBlank(value)));

const toStoredLine = (line: IngredientLine | null): Fields | null => line && withoutBlanks(line);

const fromStoredLine = (line: Partial<IngredientLine> | null | undefined): IngredientLine | null =>
    line ? { quantity: '', unit: '', ingredientId: null, note: '', ...line } : null;

const toStoredIngredient = (ingredient: RecipeIngredient): Fields =>
    withoutBlanks({
        ...ingredient,
        original: toStoredLine(ingredient.original),
        modified: toStoredLine(ingredient.modified),
    });

const fromStoredIngredient = (stored: Partial<RecipeIngredient>): RecipeIngredient => ({
    id: stored.id ?? '',
    group: stored.group ?? '',
    original: fromStoredLine(stored.original),
    modified: fromStoredLine(stored.modified),
});

/**
 * An item's fields as they are stored.
 *
 * @returns `set` holds the fields to write, `cleared` the names of fields that are blank and so are left out of the row.
 */
export function toStoredFields(sk: string, fields: Fields): { set: Fields; cleared: string[] } {
    const inKey = fieldsInKey(sk);
    const own = Object.entries(fields).filter(([name]) => !(name in inKey));
    const set = Object.fromEntries(
        own
            .filter(([, value]) => !isBlank(value))
            .map(([name, value]) => [
                name,
                sk.startsWith('recipe#') && name === 'ingredients'
                    ? (value as RecipeIngredient[]).map(toStoredIngredient)
                    : value,
            ]),
    );
    const cleared = own.filter(([, value]) => isBlank(value)).map(([name]) => name);
    return { set, cleared };
}

/** A row as the item the store works with. Blank fields inside ingredient lines are filled back in. */
export function fromRow(table: TableName, row: Row): { sk: string; v: number; data: Fields } {
    const sk = storeIdOf(table, row);
    const { v, ...fields } = row;
    for (const name of keyFieldsOf(table)) delete fields[name];
    const data: Fields = { ...fields, ...fieldsInKey(sk) };
    if (table === 'recipes' && data['ingredients'])
        data['ingredients'] = (data['ingredients'] as Partial<RecipeIngredient>[]).map(
            fromStoredIngredient,
        );
    return { sk, v: Number(v), data };
}

/** A whole item as a row. */
export function toRow(sk: string, v: number, fields: Fields): { table: TableName; row: Row } {
    const { table, key } = rowKeyOf(sk);
    return { table, row: { ...toStoredFields(sk, fields).set, ...key, v } };
}

/** A recipe's fields with the facts the list shows brought up to date with its ingredients and steps. */
export function withListFacts(fields: Fields): Fields {
    const { ingredients, steps } = fields as { ingredients?: RecipeIngredient[]; steps?: string[] };
    return {
        ...fields,
        ...(ingredients ? { lineFacts: summarizeLines(ingredients) } : {}),
        ...(steps ? { stepCount: steps.filter((step) => step.trim()).length } : {}),
    };
}

/** A recipe with every field the screens expect, whichever of them have been loaded. */
export const toRecipe = (fields: Fields): Recipe =>
    ({ name: '', ingredients: [], steps: [], ...fields }) as unknown as Recipe;

/** A meal with every field the screens expect. */
export const toMeal = (fields: Fields): Meal =>
    ({ date: null, scale: 1, cycle: '', ...fields }) as unknown as Meal;

/**
 * Whether two stored values mean the same.
 *
 * DynamoDB doesn't keep the order of an object's fields, and blank fields aren't stored, so neither counts as a
 * difference.
 */
export function isSameValue(a: unknown, b: unknown): boolean {
    if (isBlank(a) && isBlank(b)) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return a === b;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a) && Array.isArray(b))
        return a.length === b.length && a.every((element, index) => isSameValue(element, b[index]));
    const names = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...names].every((name) => isSameValue((a as Fields)[name], (b as Fields)[name]));
}
