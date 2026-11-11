// The dashboard's data, shaped for one DynamoDB table. Every thing below marked "item" is
// one table item: partition key `pk` is always "food" (one household, so one Query loads
// everything) and sort key `sk` is "<kind>#<id>". Each item carries a version `v` that a
// save must match, so two people editing the same item cannot overwrite each other.
//
// Dates are 'YYYY-MM-DD' strings in local time. Quantities are strings as a person writes
// them ("1/3", "1 1/2", "to taste") and are parsed only for maths.

export type ItemKind =
    | 'recipe'
    | 'ingredient'
    | 'meal'
    | 'cooked'
    | 'day'
    | 'suggestion'
    | 'stock'
    | 'extra'
    | 'tick'
    | 'shop'
    | 'settings';

/** A stored table item: one of the shapes below plus its key and version. */
export interface StoredItem {
    sk: string;
    v: number;
    data: unknown;
}

export const sortKey = (kind: ItemKind, id = '') => (id ? `${kind}#${id}` : kind);

// --- Recipes -------------------------------------------------------------------------------

export type Category = 'main' | 'side' | 'breakfast' | 'dessert' | 'drink';

/** One written version of an ingredient line. `item` is the display name, filled in for the UI. */
export interface IngredientLine {
    quantity: string;
    unit: string;
    ingredientId: string | null;
    note: string;
    item?: string;
}

/** A recipe ingredient: the imported line next to our edit. The effective line is `modified ?? original`. */
export interface RecipeIngredient {
    id: string;
    group: string;
    original: IngredientLine | null;
    modified: IngredientLine | null;
}

/** One ingredient use within a step. `id` is the recipe ingredient's id, not the registry id. */
export interface StepUse {
    id: string;
    quantity?: string;
    unit?: string;
    note?: string;
}

/** Item `recipe#<id>`. */
export interface Recipe {
    id: string;
    name: string;
    source?: string;
    servings?: number | null;
    trueServings?: number | null;
    category?: Category | string;
    effort?: number | null;
    prepMinutes?: number | null;
    cookMinutes?: number | null;
    tags?: string[];
    pairsWith?: string[];
    ingredients: RecipeIngredient[];
    steps: string[];
    stepIngredients?: StepUse[][];
    notes?: string;
}

/** An effective ingredient line with its row id and group, as most rules read a recipe. */
export interface ActiveIngredient extends IngredientLine {
    id: string;
    group: string;
    item: string;
}

export type RecipesById = Record<string, Recipe>;

// --- Ingredient registry -------------------------------------------------------------------

export interface Conversion {
    qty: string;
    unit: string;
    equals: string;
    toUnit: string;
}

export interface ShowAsRule {
    unit: string;
    from?: { qty: string; unit?: string };
}

/** Item `ingredient#<id>`. Optional fields are left out rather than stored empty. */
export interface IngredientInfo {
    name: string;
    aliases?: string[];
    section?: string;
    staple?: boolean;
    notListed?: boolean;
    purchase?: { qty?: string; unit: string };
    conversions?: Conversion[];
    showAs?: ShowAsRule[];
    shelfLifeDays?: number;
    thaw?: boolean;
    separateFrom?: string[];
}

/** Every ingredient by id. The rules take the registry as a whole. */
export interface Registry {
    ingredients: Record<string, IngredientInfo>;
}

// --- Plan ----------------------------------------------------------------------------------

export interface MealPart {
    recipeId: string;
    scale: number;
}

/**
 * Item `meal#<id>`: a dinner picked for a cycle. It is only a plan until it is marked
 * cooked (`cookedId` points at the history record) or skipped.
 */
export interface Meal {
    id: string;
    /** The main recipe. Absent for takeout. */
    recipeId?: string;
    /** A takeout night's name. It buys nothing, is never scheduled, cooked or rated. */
    takeout?: string;
    /** First Monday of the cycle it was picked for. */
    cycle: string;
    /** The day it is cooked, or null for picked but not on a day yet. */
    date: string | null;
    scale: number;
    sides?: MealPart[];
    /** Later dates its extra servings are eaten on. */
    leftovers?: string[];
    cookedId?: string;
    skipped?: boolean;
}

/** One stock change made by cooking or shopping, kept so Undo can reverse exactly that. */
export interface StockChange {
    stockId: string;
    /** The stock item before the change; null if the change created it. */
    before: StockItem | null;
    /** The stock item after the change; null if the change used it up. */
    after: StockItem | null;
}

/**
 * Item `cooked#<id>`: a meal that was actually made. History, ratings and "Last made" read
 * these, so changing or clearing a plan cannot erase them.
 */
export interface Cooked {
    id: string;
    recipeId: string;
    date: string;
    scale: number;
    sides?: MealPart[];
    /** The plan meal it came from, if any. */
    mealId?: string;
    ratings?: Record<string, number>;
    ratingNote?: string;
    /** What cooking took out of stock. */
    stockChanges?: StockChange[];
}

/** Item `day#<date>`: that date's change from its weekday's usual. */
export interface DayOverride {
    effort?: number;
    cook?: boolean;
}

/** Item `suggestion#<cycle>`: the scheduler's saved answer and what it was based on. */
export interface Recommendation {
    settings: string;
    meals: Record<string, string>;
    placed: Record<string, string>;
    days: Record<string, string | null>;
}

// --- Stock and shopping --------------------------------------------------------------------

export type StockLocation = 'fridge' | 'freezer' | 'pantry' | '';

/**
 * Item `stock#<id>`: something in the house now. A blank or non-numeric `qty` counts as
 * none. A staple has no amount: being listed means we have it.
 */
export interface StockItem {
    id: string;
    ingredientId: string;
    qty?: string;
    unit?: string;
    location?: StockLocation;
    added?: string;
}

/** Item `extra#<id>`: a free-form grocery line (milk, paper towels) for one trip. */
export interface GroceryExtra {
    id: string;
    cycle: string;
    name: string;
    section?: string;
}

/**
 * Item `tick#<cycle>#<line>`: "in the cart", shared by both phones. `line` is an ingredient
 * id or an extra's id. `amount` is the line's text when ticked; the tick clears itself if
 * the amount changes.
 */
export interface Tick {
    cycle: string;
    line: string;
    amount: string;
}

/** Item `shop#<id>`: one "Done shopping", with the stock it added so it can be undone. */
export interface Shop {
    id: string;
    cycle: string;
    date: string;
    stockChanges: StockChange[];
}

// --- Settings ------------------------------------------------------------------------------

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface Weights {
    effort: number;
    freshness: number;
    variety: number;
    cost: number;
    recency: number;
}

/** Item `settings` (a single item). */
export interface Settings {
    people: string[];
    /** Any Monday that begins a cycle. */
    cycleStart: string;
    dayEffort: Record<Weekday, number>;
    noCookDays: Weekday[];
    weights: Weights;
    calendarId: string;
}
