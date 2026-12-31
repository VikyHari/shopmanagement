/** The cafe's own names for its dishes and menu sections. Display only: the stored name stays the plain one, so pictures,
 *  recipes, stock, the kitchen and past bills are unaffected, and customers always see what the dish is underneath. */
const DISH: Record<string, string> = {
  "classic-veg-burger": "Moon Garden Burger", "cheese-veg-burger": "Golden Orbit Burger", "paneer-crunch-burger": "Lunar Paneer Crunch",
  "bbq-chicken-burger": "Dark Galaxy BBQ", "zinger-burger": "Eclipse Zinger", "crispy-strips-burger": "Meteor Crunch Burger",
  "salted-fries": "Stardust Fries", "peri-peri-fries": "Solar Flare Fries", "cheesy-fries": "Golden Galaxy Fries", "loaded-chicken-fries": "Moon Crunch",
  "smileys-8-pcs": "Happy Moons", "potato-wedges": "Lunar Wedges",
  "chicken-popcorn-regular": "Meteor Popcorn", "peri-peri-popcorn": "Solar Popcorn", "korean-popcorn": "Seoul Eclipse", "chilli-popcorn-indo-chinese": "Cosmic Chilli Popcorn",
  "chicken-nuggets-6-pcs": "Golden Moon Nuggets", "chicken-strips-4-pcs": "Lunar Crunch Strips",
  "fried-chicken-2-pcs": "Half Moon Fried Chicken", "fried-chicken-4-pcs": "Full Moon Fried Chicken", "veg-nuggets-6-pcs": "Garden Star Nuggets",
  "chicken-tikka-wrap": "Tikka Eclipse Wrap", "peri-peri-popcorn-wrap": "Firestorm Wrap", "veg-crunch-wrap": "Garden Orbit Wrap",
  "veg-cheese-grilled-sandwich": "Moon Melt Sandwich", "chicken-tikka-sandwich": "Smoky Orbit Sandwich", "chicken-sausage-hot-dog": "Astro Dog",
  "plain-bread-omelette": "Sunrise Egg Toast", "cheese-bread-omelette": "Golden Sunrise Toast", "chicken-sausage-bread-omelette": "Rocket Egg Toast", "chicken-tikka-bread-omelette": "Tikka Sunrise Toast",
  "vanilla-shake": "Moonlight Vanilla", "chocolate-shake": "Dark Galaxy", "oreo-shake": "Midnight Cookies", "biscoff-shake": "Caramel Eclipse",
  "hazelnut-nutty-shake": "Hazelnut Nebula", "strawberry-shake": "Pink Moon", "mango-shake": "Golden Sun", "cold-coffee": "Midnight Brew", "extra-ice-cream-scoop": "Extra Moon Scoop",
  "virgin-mojito": "Lunar Breeze", "blue-lagoon": "Blue Nebula",
  "veg-corn-maggi": "Golden Corn Maggi", "peri-peri-maggi": "Solar Flame Maggi", "cheese-maggi": "Milky Way Maggi", "chicken-sausage-maggi": "Rocket Sausage Maggi",
  "chicken-popcorn-maggi": "Meteor Crunch Maggi", "maggi": "Midnight Classic Maggi",
  "veg-momos": "Green Moon Momos", "paneer-momos": "Ivory Moon Momos", "chicken-momos": "Lunar Chicken Momos", "chicken-schezwan-momos": "Red Eclipse Momos",
  "classic-belgian-waffle": "Golden Moon Waffle", "chocolate-waffle": "Chocolate Orbit Waffle", "triple-chocolate-waffle": "Dark Eclipse Waffle",
  "vanilla-ice-cream-scoop": "Snow Moon", "chocolate-ice-cream-scoop": "Midnight Moon", "strawberry-ice-cream-scoop": "Rose Moon", "mango-ice-cream-scoop": "Sunshine Scoop", "butterscotch-ice-cream-scoop": "Amber Moon",
  "tea": "Dawn Chai", "ginger-tea": "Golden Ginger Chai", "lemon-tea": "Citrus Dawn Tea", "filter-coffee": "Moon Filter Brew", "hot-chocolate": "Velvet Moon Cocoa",
  "snack-duo": "Two Stars Combo", "veg-meal": "Green Orbit Meal", "chicken-meal": "Lunar Feast", "zinger-meal": "Eclipse Feast", "maggi-tea": "Midnight Break",
  "player-pack-2": "Duo Mission", "team-box-6-7": "Galaxy Squad Box", "sweet-pair": "Moonlight Date",
};
const SECTION: Record<string, string> = {
  burgers: "Lunar Burgers", fries_sides: "Orbit Bites", chicken_bites: "Cosmic Crunch", veg_snacks: "Green Orbit", wraps: "Lunar Rolls",
  sandwiches: "Toasted Galaxy", shakes: "Milky Way", mocktails: "Cosmic Coolers", maggi: "Midnight Noodles", momos: "Moon Pockets",
  waffles: "Lunar Desserts", ice_cream: "Frozen Moons", hot_drinks: "Lunar Brews", combos: "Moon Missions",
};
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const signatureName = (name: string): string | null => DISH[slug(name)] ?? null;
/** For the owner and staff screens: the plain name first, so the dish is recognised, then what customers call it. */
export const bothNames = (name: string): string => (signatureName(name) ? `${name} · ${signatureName(name)}` : name);
export const signatureSection = (code: string, plain: string): string => (SECTION[code] ? `${SECTION[code]} · ${plain}` : plain);

/** The eleven dishes the cafe puts first, in the order they are shown. */
const ELEVEN = ["loaded-chicken-fries", "korean-popcorn", "zinger-burger", "crispy-strips-burger", "peri-peri-popcorn-wrap", "oreo-shake", "biscoff-shake", "cold-coffee", "blue-lagoon", "triple-chocolate-waffle", "team-box-6-7"];
export const moonEleven = <T extends { name: string }>(items: T[]): T[] => ELEVEN.flatMap((s) => items.filter((i) => slug(i.name) === s));
