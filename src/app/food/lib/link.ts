// Linking recipe ingredients to the registry, and merging two registry entries. The old app
// did this on its server; here it runs in the browser. Everything is pure: each function
// returns the changed things and the caller saves them.
import { IngredientInfo, IngredientLine, Recipe, RecipeIngredient, Registry } from './model';
import { matchIngredient } from './match';
import { parseQuantity } from './quantity';
import { freeId, slugify } from './recipe';
import { knownConversionsFor } from './units';

const nameKey = (name: unknown) =>
    String(name ?? '')
        .trim()
        .toLowerCase();

export interface Linked {
    recipe: Recipe;
    /** The registry with any new entries added. */
    registry: Registry;
    /** Ids of entries created for names nothing matched. */
    created: string[];
}

/**
 * Replace ingredient names with registry ids. Any version with an `item` name is linked by
 * that name (its name, an alias, or the same words once plurals and prep words are set
 * aside), creating a registry entry when nothing matches. Versions that carry only an
 * `ingredientId` are left alone. So typing a different name picks a different ingredient;
 * it never renames one.
 */
export function linkRecipe(recipe: Recipe, registry: Registry): Linked {
    const ingredients = { ...registry.ingredients };
    const created: string[] = [];

    const link = (version: IngredientLine | null): IngredientLine | null => {
        if (!version || typeof version.item !== 'string') return version;
        const name = nameKey(version.item);
        let id = name ? (matchIngredient(version.item, { ingredients })?.id ?? null) : null;
        if (name && !id) {
            id = freeId(slugify(name) || 'ingredient', (x) => !!ingredients[x]);
            // Matching ignores case, but the name keeps the capitals it was typed with.
            ingredients[id] = { name: version.item.trim() };
            created.push(id);
        }
        return {
            quantity: version.quantity ?? '',
            unit: version.unit ?? '',
            ingredientId: id,
            note: version.note ?? '',
        };
    };

    const linked = {
        ...recipe,
        ingredients: recipe.ingredients.map((ing) => ({
            ...ing,
            original: link(ing.original),
            modified: link(ing.modified),
        })),
    };
    return { recipe: linked, registry: { ingredients }, created };
}

/**
 * The standard conversions each ingredient needs for the units recipes use it in (1 cup =
 * 16 tbsp when one recipe says cups and another tbsp). Returns only the entries that
 * changed, by id.
 */
export function fillKnownConversions(
    registry: Registry,
    recipes: Recipe[],
): Record<string, IngredientInfo> {
    const unitsById = new Map<string, Set<string>>();
    for (const recipe of recipes) {
        for (const ing of recipe.ingredients) {
            const version = ing.modified ?? ing.original;
            if (!version?.ingredientId || parseQuantity(version.quantity) == null) continue;
            if (!unitsById.has(version.ingredientId))
                unitsById.set(version.ingredientId, new Set());
            unitsById.get(version.ingredientId)!.add(version.unit ?? '');
        }
    }
    const changed: Record<string, IngredientInfo> = {};
    for (const [id, units] of unitsById) {
        const entry = registry.ingredients[id];
        if (!entry) continue;
        const extra = knownConversionsFor([...units], entry.conversions ?? []);
        if (extra.length)
            changed[id] = { ...entry, conversions: [...(entry.conversions ?? []), ...extra] };
    }
    return changed;
}

/** A recipe's ingredients with every line that points at `from` pointing at `into` instead. */
export function repointIngredients(
    ingredients: RecipeIngredient[],
    from: string,
    into: string,
): RecipeIngredient[] {
    const repoint = (line: IngredientLine | null): IngredientLine | null =>
        line?.ingredientId === from ? { ...line, ingredientId: into } : line;
    return ingredients.map((ingredient) => ({
        ...ingredient,
        original: repoint(ingredient.original),
        modified: repoint(ingredient.modified),
    }));
}

export interface Merged {
    /** Registry entries that changed, by id. `from` is not among them: it is deleted. */
    ingredients: Record<string, IngredientInfo>;
    /** Ids of the recipes that point at `from`, whose ingredients need repointing. */
    recipeIds: string[];
}

/** An entry without empty optional fields, which are left out rather than stored. */
function tidy(info: IngredientInfo): IngredientInfo {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(info)) {
        if (v == null || v === false || (Array.isArray(v) && !v.length)) continue;
        out[k] = v;
    }
    return out as unknown as IngredientInfo;
}

/**
 * Merge ingredient `from` into `into`: repoint every recipe and stock item, combine registry
 * settings (`into` wins), keep the old name and its aliases as aliases so imports using that
 * wording find the merged ingredient, and drop the old entry.
 */
export function mergeIngredient(
    from: string,
    into: string,
    registry: Registry,
    recipes: Recipe[],
): Merged {
    const source = registry.ingredients[from];
    const target = registry.ingredients[into];
    if (!source || !target || from === into) throw new Error('Unknown ingredient id');

    const touched = recipes
        .filter((r) =>
            r.ingredients.some(
                (i) => i.original?.ingredientId === from || i.modified?.ingredientId === from,
            ),
        )
        .map((r) => ({
            ...r,
            ingredients: repointIngredients(r.ingredients, from, into),
        }));

    const aliases = [
        ...new Set([...(target.aliases ?? []), source.name, ...(source.aliases ?? [])]),
    ].filter((a) => nameKey(a) !== nameKey(target.name));
    // "Not the same as" marks: the merged ingredient keeps both sides' marks, and others
    // pointing at the old id now point at it.
    const separate = new Set([...(target.separateFrom ?? []), ...(source.separateFrom ?? [])]);
    separate.delete(from);
    separate.delete(into);

    const changed: Record<string, IngredientInfo> = {
        [into]: tidy({
            ...source,
            ...target,
            aliases,
            staple: !!(source.staple || target.staple),
            section: target.section ?? source.section,
            shelfLifeDays: target.shelfLifeDays ?? source.shelfLifeDays,
            thaw: !!(source.thaw || target.thaw),
            purchase: target.purchase ?? source.purchase,
            conversions: [...(target.conversions ?? []), ...(source.conversions ?? [])],
            separateFrom: [...separate].sort(),
            stock: [...(target.stock ?? []), ...(source.stock ?? [])],
        }),
    };
    for (const [id, info] of Object.entries(registry.ingredients)) {
        if (id === into || id === from || !info.separateFrom?.includes(from)) continue;
        changed[id] = {
            ...info,
            separateFrom: [
                ...new Set(info.separateFrom.map((x) => (x === from ? into : x))),
            ].sort(),
        };
    }

    // Fill standard conversions against the recipes as they are after the merge.
    const after: Registry = { ingredients: { ...registry.ingredients, ...changed } };
    delete after.ingredients[from];
    const touchedIds = new Set(touched.map((r) => r.id));
    const allRecipes = [...recipes.filter((r) => !touchedIds.has(r.id)), ...touched];
    return {
        ingredients: { ...changed, ...fillKnownConversions(after, allRecipes) },
        recipeIds: touched.map((r) => r.id),
    };
}
