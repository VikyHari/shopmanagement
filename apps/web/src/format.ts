const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });

/** Paise (integer) → "₹3,420" with Indian digit grouping. */
export function rupees(paise: number): string {
  return inr.format(paise / 100);
}
