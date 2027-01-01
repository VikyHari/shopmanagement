/** The cafe's own menu pictures (public/dishes), made with an AI image tool: illustrations, not photos of the food served.
 *  Each file is named after its dish. A dish gets a picture only by its exact name, so it never shows another flavour or meat. */
const OWN = new Set([
  "classic-veg-burger",
  "cheese-veg-burger",
  "paneer-crunch-burger",
  "bbq-chicken-burger",
  "zinger-burger",
  "crispy-strips-burger",
  "peri-peri-fries",
  "salted-fries",
  "cheesy-fries",
  "loaded-chicken-fries",
  "chicken-popcorn-regular",
  "peri-peri-popcorn",
  "korean-popcorn",
  "chilli-popcorn-indo-chinese",
  "chicken-nuggets-6-pcs",
  "chicken-strips-4-pcs",
  "chicken-tikka-wrap",
  "peri-peri-popcorn-wrap",
  "vanilla-shake",
  "chocolate-shake",
  "oreo-shake",
  "biscoff-shake",
  "hazelnut-nutty-shake",
  "strawberry-shake",
  "mango-shake",
  "cold-coffee",
  "virgin-mojito",
  "blue-lagoon",
  "maggi",
  "veg-corn-maggi",
  "peri-peri-maggi",
  "cheese-maggi",
  "chicken-sausage-maggi",
  "chicken-popcorn-maggi",
  "veg-momos",
  "chicken-momos",
  "chicken-schezwan-momos",
  "classic-belgian-waffle",
  "chocolate-waffle",
  "hot-chocolate",
  "fried-chicken-2-pcs",
  "fried-chicken-4-pcs",
  "triple-chocolate-waffle",
  "snack-duo",
  "veg-meal",
  "chicken-meal",
  "player-pack-2",
  "team-box-6-7",
  "sweet-pair",
]);
/** Dishes that share a picture: the filling of a steamed momo cannot be seen; the others are the same food under the launch menu's names. */
const SAME: Record<string, string> = { "paneer-momos": "veg-momos", "crispy-chicken-burger": "zinger-burger",
  "chicken-nuggets": "chicken-nuggets-6-pcs", "lunar-cheese-fries": "cheesy-fries", "chicken-eclipse-fries": "loaded-chicken-fries", "chicken-popcorn": "chicken-popcorn-regular", "chocolate-milkshake": "chocolate-shake", "oreo-milkshake": "oreo-shake" };
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function dishPhoto(name: string): string | null {
  const s = slug(name), file = SAME[s] ?? s;
  return OWN.has(file) ? `/dishes/${file}.webp` : null;
}

/** Glasses stand at the back of the tray; everything else is heaped in front. */
export const isDrink = (name: string) => /shake|mojito|lagoon|coffee|\btea\b|soda|juice|lassi|water|cola|hot chocolate/i.test(name) && !/\+|pair/i.test(name);
