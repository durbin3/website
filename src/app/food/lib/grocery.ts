import { bySection } from './ingredients';
import { Meal, RecipesById, Registry, StockItem } from './model';
import { Need, amountText, computeNeeds } from './needs';
import { AmountPart } from './units';

export interface GroceryLine {
    id: string;
    name: string;
    /** What to buy, as text. */
    amount: string;
    used: string;
    usedAs: AmountPart | null;
    haveStaple: boolean;
    /** What the amount is made of, when it differs from what's used. */
    detail: string;
    /** In stock already: a staple on hand, or nothing left to buy. */
    covered: boolean;
    unconverted: boolean;
    sources: string[];
    section: string | null;
    staple: boolean;
    notListed: boolean;
    need: Need;
}

export interface GroceryList {
    /** To buy, not staples. */
    groceries: GroceryLine[];
    /** Staples not on hand: check before buying. */
    pantry: GroceryLine[];
    /** Covered by stock. */
    stored: GroceryLine[];
    /** Ingredients left off the list ("taco toppings"), so the list can mention them. */
    notListed: GroceryLine[];
}

/**
 * The grocery list for the meals still to be made (and their sides): totals converted with
 * each ingredient's own conversions, less what's in stock, rounded up to pack sizes.
 */
export function buildGroceryList(
    meals: Pick<Meal, 'recipeId' | 'takeout' | 'scale' | 'sides'>[],
    recipesById: RecipesById,
    registry: Registry,
    stock: StockItem[],
): GroceryList {
    const lines = computeNeeds(meals, recipesById, registry, stock)
        .map((n): GroceryLine => {
            const other = n.storedOther.length
                ? `${n.storedOther.join(' + ')} in storage doesn't convert, so isn't counted`
                : '';
            return {
                id: n.id,
                name: n.name,
                amount: n.math ? buyText(n) : n.used,
                used: n.used,
                usedAs: n.usedAs,
                haveStaple: n.haveStaple,
                detail: [n.math ? detailText(n) : '', other].filter(Boolean).join('; '),
                covered: n.haveStaple || (!!n.math && n.math.buyQty <= 0),
                unconverted: n.unconverted,
                sources: n.sources,
                section: n.section,
                staple: n.staple,
                notListed: n.notListed,
                need: n,
            };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

    const listed = lines.filter((l) => !l.notListed);
    return {
        groceries: listed.filter((l) => !l.staple && !l.covered),
        pantry: listed.filter((l) => l.staple && !l.covered),
        stored: listed.filter((l) => l.covered),
        notListed: lines.filter((l) => l.notListed),
    };
}

/** "2 lb" or, for packs that aren't a single unit, "4 lb (2 packs)". */
function buyText(n: Need): string {
    const { buyQty, packs, pack } = n.math!;
    const text = amountText(n, buyQty);
    return packs != null && (packs > 1 || (pack && pack.qty !== 1 && packs))
        ? `${text} (${packs} pack${packs === 1 ? '' : 's'})`
        : text;
}

/** What the amount is made of: what the meals use, what's in stock, what's left over. */
function detailText(n: Need): string {
    const { usedQty, haveQty, buyQty, leftoverQty } = n.math!;
    const parts = [`use ${amountText(n, usedQty)}`];
    if (haveQty > 0) parts.push(`have ${amountText(n, haveQty)} in storage`);
    if (leftoverQty > 1e-9) parts.push(`${amountText(n, leftoverQty)} left over`);
    // Bought exactly what's used: nothing worth explaining.
    return haveQty <= 0 && leftoverQty <= 1e-9 && buyQty > 0 ? '' : parts.join(', ');
}

/** The list as plain text, by section then staples, skipping ticked lines. */
export function groceryListText(
    list: Pick<GroceryList, 'groceries' | 'pantry'>,
    checked: (line: GroceryLine) => boolean = () => false,
): string {
    const line = (l: GroceryLine) => `- ${l.name}${l.amount ? `: ${l.amount}` : ''}`;
    const sections: string[] = [];
    const toBuy = list.groceries.filter((l) => !checked(l));
    const toCheck = list.pantry.filter((l) => !checked(l));
    for (const group of bySection(toBuy))
        sections.push([group.label, ...group.lines.map(line)].join('\n'));
    if (toCheck.length)
        sections.push(['Staples (check before buying)', ...toCheck.map(line)].join('\n'));
    return sections.join('\n\n');
}
