import { useState } from "react";
import { api, fmtQty, useFetch } from "../api";
import { Card } from "./Tbl";
import { StatusChip } from "./StatusChip";
import { Field, Loading, Notice, errText } from "./ui";

interface Pending { saleLineId: string; billNo: string; name: string; productLine: string; uom: string; remainingMilli: number; voidedBy: string }

/** Goods of cancelled bills: each line must end as discarded, or inspected and put back through a counted stock adjustment. */
export function VoidGoods() {
  const { data, error, loading, reload } = useFetch<Pending[]>("/void-dispositions/pending", 30000);
  const [note, setNote] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ kind: "ok" | "bad" | "warn"; text: string } | null>(null);
  const act = async (p: Pending, disposition: "discard" | "return_to_shelf") => {
    try {
      const r = await api<{ next: string }>("POST", "/void-dispositions", { saleLineId: p.saleLineId, qtyMilli: p.remainingMilli, disposition, note: note[p.saleLineId] ?? "" });
      setMsg({ kind: disposition === "discard" ? "ok" : "warn", text: r.next }); await reload();
    } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  };
  return (
    <Card title="Cancelled bills: what happened to the goods?">
      <p className="sub">A cancelled bill does not put stock back by itself. For each line, write what you checked and either discard it, or (sealed packaged goods only, checked by a different person than the one who cancelled) mark it to return to the shelf and then add it back with a counted stock adjustment.</p>
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      <Loading error={error} loading={loading} />
      {data && data.length === 0 && <p className="sub">Every cancelled line is accounted for.</p>}
      {data?.map((p) => (
        <div key={p.saleLineId} className="appr">
          <div style={{ flex: "1 1 260px" }}><StatusChip tone="warn" icon="⏳" text="Open" /> <b>{p.name}</b> · {fmtQty(p.remainingMilli, p.uom)} · {p.billNo}<div className="sub">cancelled by {p.voidedBy}</div></div>
          <span className="row">
            <Field label="What did you check?"><input aria-label={`Note for ${p.name} on ${p.billNo}`} value={note[p.saleLineId] ?? ""} onChange={(e) => setNote({ ...note, [p.saleLineId]: e.target.value })} /></Field>
            <button type="button" disabled={!(note[p.saleLineId] ?? "").trim()} onClick={() => void act(p, "discard")}>Discard</button>
            {p.productLine === "packaged" && <button type="button" disabled={!(note[p.saleLineId] ?? "").trim()} onClick={() => void act(p, "return_to_shelf")}>Return to shelf</button>}
          </span>
        </div>
      ))}
    </Card>
  );
}
