/** Illustration photos for the table ordering page (public/dishes, credits in credits.html).
 *  A dish only gets a picture when the picture cannot mislead: never chicken for a veg dish, never a different flavour. */
const RULES: [RegExp, string][] = [
  [/^(classic|cheese) veg burger/i, "veg-burger"],
  [/^(bbq chicken|zinger|crispy strips) burger/i, "chicken-burger"],
  [/^(salted|cheesy) fries/i, "fries"],
  [/^peri peri fries/i, "peri-fries"],
  [/^chicken nuggets/i, "nuggets"],
  [/^chicken strips/i, "strips"],
  [/popcorn(?!.*(wrap|maggi))/i, "popcorn"],
  [/^fried chicken/i, "fried-chicken"],
  [/^(veg|paneer) momos/i, "veg-momos"],
  [/^chicken (schezwan )?momos/i, "chicken-momos"],
  [/^cold coffee/i, "cold-coffee"],
  [/^virgin mojito/i, "mojito"],
  [/^(oreo|chocolate) shake/i, "shake"],
  [/^chocolate waffle/i, "chocolate-waffle"],
  [/^triple chocolate waffle/i, "triple-waffle"],
];

export function dishPhoto(name: string): string | null {
  const hit = RULES.find(([re]) => re.test(name));
  return hit ? `/dishes/${hit[1]}.webp` : null;
}

/** Glasses stand at the back of the tray; everything else is heaped in front. */
export const isDrink = (name: string) => /\/(cold-coffee|mojito|shake)\.webp$/.test(dishPhoto(name) ?? "") || /shake|mojito|coffee|tea|soda|juice|lassi|water|cola|chocolate \(hot\)|hot chocolate/i.test(name);
