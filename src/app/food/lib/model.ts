// The dashboard's data. Every thing below marked "item" is one row in a DynamoDB table; which
// table is in data/tables.ts. The store knows an item by `sk`, "<kind>#<id>". Each item carries
// a version `v` that a save must match, so two people editing the same item cannot overwrite
// each other.
//
// Dates are 'YYYY-MM-DD' strings in local time. Quantities are strings as a person writes
// them ("1/3", "1 1/2", "to taste") and are parsed only for maths.

export type ItemKind =
    'recipe' | 'ingredient' | 'meal' | 'day' | 'suggestion' | 'extra' | 'tick' | 'settings';

/** A stored item: one of the shapes below plus its key and version. */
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

/** What the recipe list needs to know about a recipe's ingredients, so it can load without them. */
export interface LineFacts {
    /** Ids of the ingredients it uses, for search. */
    uses: string[];
    /** Typed in by hand: no ingredient has an imported original. */
    isHandMade: boolean;
    /** Changes made to an imported recipe; 0 for one typed in by hand. */
    changeCount: number;
    /** Some amount isn't a number ("lil bit"), so the grocery list can't add it up. */
    hasUnclearAmounts: boolean;
}

/** Item `recipe#<id>`. Screens load only some of its fields; see data/store.ts. */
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
    /** Worked out from `ingredients` whenever they are saved. */
    lineFacts?: LineFacts;
    /** Worked out from `steps` whenever they are saved. */
    stepCount?: number;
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
    /** What is in the house now. Usually one entry; more when it is kept in two places. */
    stock?: StockEntry[];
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
 * Item `meal#<id>`: a dinner picked for a cycle. It is only a plan until it is marked cooked
 * or skipped. Cooked meals are the history that ratings and "Last made" read.
 */
export interface Meal {
    id: string;
    /** The main recipe. Absent for takeout. */
    recipeId?: string;
    /** A takeout night's name. It buys nothing, is never scheduled, cooked or rated. */
    takeout?: string;
    /** First Monday of its cycle. The store works it out from `date` when it has one. */
    cycle: string;
    /** The day it is cooked, or null for picked but not on a day yet. */
    date: string | null;
    scale: number;
    sides?: MealPart[];
    /** Later dates its extra servings are eaten on. */
    leftovers?: string[];
    /** The date it was made, once it is marked cooked. */
    cookedOn?: string;
    skipped?: boolean;
    /** Made without being planned, so it is history only and never shows on the plan. */
    isUnplanned?: boolean;
    /** Each person's 1-5 score, once cooked. */
    ratings?: Record<string, number>;
    ratingNote?: string;
}

/** One change that cooking or shopping makes to what is in the house. */
export interface StockChange {
    stockId: string;
    /** The stock item before the change; null if the change created it. */
    before: StockItem | null;
    /** The stock item after the change; null if the change used it up. */
    after: StockItem | null;
}

/** A meal that was actually made, as history, ratings and "Last made" read it. */
export interface Cooked {
    /** The meal's id. */
    id: string;
    recipeId: string;
    date: string;
    scale: number;
    sides?: MealPart[];
    ratings?: Record<string, number>;
    ratingNote?: string;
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
 * Something in the house now, stored on its ingredient. A blank or non-numeric `qty` counts
 * as none. A staple has no amount: being listed means we have it.
 */
export interface StockEntry {
    id: string;
    qty?: string;
    unit?: string;
    location?: StockLocation;
    added?: string;
}

/** A stock entry with the ingredient it belongs to, as the rules read it. */
export interface StockItem extends StockEntry {
    ingredientId: string;
}

/** Item `extra#<cycle>#<id>`: a free-form grocery line (milk, paper towels) for one trip. */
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
