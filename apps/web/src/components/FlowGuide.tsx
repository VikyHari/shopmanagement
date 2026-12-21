import { Link } from "react-router-dom";
import { useAuth } from "../auth";

const STEPS = [
  { path: "/purchasing", n: 1, name: "Buy", text: "Order goods from a supplier and receive them", perms: ["purchase.request", "grn.write", "purchase.approve", "supplier.pay.execute"] },
  { path: "/inventory", n: 2, name: "Stock", text: "Received goods appear on the shelf", perms: ["stock.view", "stock.count"] },
  { path: "/menu", n: 3, name: "Menu", text: "What you sell and its price. Sold only while stock lasts", perms: ["product.write", "billing.config"] },
] as const;

/** One strip, shown on Purchasing, Inventory and Menu, so nobody has to guess how the three fit together. */
export function FlowGuide({ here }: { here: (typeof STEPS)[number]["path"] }) {
  const { can } = useAuth();
  return (
    <nav className="flowguide" aria-label="How buying, stock and the menu fit together">
      <ol>
        {STEPS.map((s) => {
          const body = <><span className="fg-n" aria-hidden="true">{s.n}</span><span><b>{s.name}</b><span className="fg-t">{s.text}</span></span></>;
          return (
            <li key={s.path} className={s.path === here ? "here" : undefined} aria-current={s.path === here ? "step" : undefined}>
              {s.path === here || !can(...s.perms) ? <div className="fg-step">{body}</div> : <Link className="fg-step" to={s.path}>{body}</Link>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
