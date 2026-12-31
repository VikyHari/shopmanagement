import { fmtQty } from "../api";
import { rupees } from "../format";

export interface Score {
  days: number; limit: number;
  waste: { score: number | null; costPaise: number };
  shortage: { score: number | null; costPaise: number; items: { name: string; uom: string; qtyMilli: number; costPaise: number }[]; counted: number; ofItems: number };
}

const Chip = ({ kind, children }: { kind: "ok" | "bad" | "warn"; children: string }) => (
  <span className={`chip ${kind}`}><span aria-hidden="true">{kind === "ok" ? "✓" : "⚠"}</span> {children}</span>
);

export function InventoryScore({ s }: { s: Score }) {
  const { waste, shortage, limit } = s;
  return (
    <section className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
      <div className="card">
        <h2>Waste score</h2>
        {waste.score === null ? <p className="sub">No stock used in the last {s.days} days, so there is nothing to score.</p> : (
          <>
            <p><b>{waste.score} / 10</b> <Chip kind={waste.score < limit ? "ok" : "bad"}>{waste.score < limit ? "Manageable" : "Over the limit"}</Chip></p>
            <p className="sub">{rupees(waste.costPaise)} thrown away, damaged or expired in {s.days} days. Keep it below {limit}; 1 point is 1% of the stock used.</p>
          </>
        )}
      </div>
      <div className="card">
        <h2>Shortage score</h2>
        {shortage.score === null ? <p><Chip kind="warn">Not known</Chip></p> : (
          <p><b>{shortage.score} / 10</b> <Chip kind={shortage.items.length === 0 ? "ok" : "bad"}>{shortage.items.length === 0 ? "No shortage" : "Shortage"}</Chip></p>
        )}
        <p className="sub">{shortage.counted === 0 ? `Nothing has been counted in the last ${s.days} days. Missing stock only shows up when you count it.` : `${shortage.counted} of ${shortage.ofItems} items counted in ${s.days} days.${shortage.items.length ? ` ${rupees(shortage.costPaise)} missing that the system did not know about.` : ""}`}</p>
        {shortage.items.length > 0 && (
          <table>
            <thead><tr><th>Item</th><th className="n">Short by</th><th className="n">Cost</th></tr></thead>
            <tbody>{shortage.items.map((i) => <tr key={i.name}><td>{i.name}</td><td className="n">{fmtQty(i.qtyMilli, i.uom)}</td><td className="n">{rupees(i.costPaise)}</td></tr>)}</tbody>
          </table>
        )}
      </div>
    </section>
  );
}
