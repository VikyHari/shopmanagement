import { useState } from "react";
import { api, fmtQty, parseRupees, useFetch } from "../api";
import { useAuth } from "../auth";
import { KpiCard } from "../components/KpiCard";
import { Card, Tbl } from "../components/Tbl";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";
import { rupees } from "../format";
import { businessDayNow } from "./Finance";

type Status = "ok" | "warn" | "bad" | "unknown";
interface Kpi { key: string; label: string; valueBp: number | null; valueText: string; targetText: string; status: Status; why: string; action: string }
interface Scorecard {
  from: string; to: string; days: number; bills: number; netSalesPaise: number; avgBillPaise: number; avgSalesPerDayPaise: number; breakEvenSalesPerDayPaise: number | null; breakEvenNote: string;
  unclassifiedExpenses: { category: string; paise: number }[]; kpis: Kpi[]; attention: number;
}
type MenuClass = "star" | "plowhorse" | "puzzle" | "dog" | "not_enough_data";
interface PriceItem { productId: string; name: string; soldAs: string; pricePaise: number | null; costPaise: number | null; foodCostBp: number | null; marginPaise: number | null; status: "cost_unknown" | "loss" | "high_cost" | "ok";
  suggestedPricePaise: number | null; orders: number; menuClass: MenuClass; advice: string; extraProfitIfRepricedPaise: number }
interface Pricing { targetFoodCostBp: number; note: string; menuEngineeringReady: boolean; items: PriceItem[]; totals: { priceProblems: number; costUnknown: number; extraProfitIfRepricedPaise: number }; gst: { mode: string; rateBp: number } }
interface CostItem { productId: string; name: string; latestUnitPaise: number; previousUnitPaise: number; changeBp: number; status: "up" | "down" | "steady"; affectsDishes: string[]; advice: string }
interface StockItem { productId: string; name: string; uom: string; onHandMilli: number; usedPerDayMilli: number; daysOfCover: number | null; minimumMilli: number; suggestedMinimumMilli: number | null; minimumLooksWrong: boolean; status: string; advice: string }
interface SafetyItem { key: string; label: string; section: string; needsReading: boolean; done: boolean; doneBy: string | null; doneAt: string | null; readingC: number | null }
interface Safety { day: string; items: SafetyItem[]; dailyDone: number; dailyTotal: number; temps: { id: string; kind: string; place: string; readingC: number; inRange: boolean; actionTaken: string | null; at: string; by: string }[];
  problems: string[]; notes: string[]; licences: { id: string; name: string; number: string; authority: string | null; expiresOn: string; daysLeft: number; status: string }[] }
interface Section { id: string; title: string; icon: string; summary: string; dos: string[]; donts: string[]; mistakes?: string[]; rules?: { name: string; rule: string }[]; howSystemHelps: string[]; verify?: string[] }
interface Targets { targets: { key: string; label: string; value: number; unit: "bp" | "paise" | "days"; isDefault: boolean; guideline: string; setBy: string | null; reason: string | null }[]; expenseClasses: { category: string; class: string | null; suggested: string | null }[] }

const TABS = ["Scorecard", "Pricing", "Costs and stock", "Food safety", "Playbook", "Setup"] as const;
type Tab = (typeof TABS)[number];
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const pct = (bp: number) => `${(bp / 100).toFixed(1)}%`;
const hhmm = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" }).format(new Date(iso));
const STATUS: Record<Status, [string, string, string]> = { ok: ["ok", "✓", "On target"], warn: ["warn", "⚠", "Watch"], bad: ["bad", "✕", "Off target"], unknown: ["lav", "–", "Not enough data"] };
const Chip = ({ tone, icon, text }: { tone: string; icon: string; text: string }) => <span className={`chip ${tone}`}><span aria-hidden="true">{icon}</span> {text}</span>;
const CLASS_NAME: Record<MenuClass, string> = { star: "★ Star", plowhorse: "Plowhorse", puzzle: "Puzzle", dog: "Dog", not_enough_data: "Not enough sales yet" };
const PRICE_CHIP: Record<PriceItem["status"], [string, string, string]> = { ok: ["ok", "✓", "Good"], high_cost: ["warn", "⚠", "Cost high"], loss: ["bad", "✕", "Loses money"], cost_unknown: ["lav", "?", "Cost unknown"] };
const SAFE = { chiller: { max: 5, label: "Chiller: 5 °C or below" }, freezer: { max: -18, label: "Freezer: −18 °C or below" }, hot_hold: { min: 60, label: "Hot holding: 60 °C or above" } } as const;
const outOfRange = (kind: keyof typeof SAFE, c: number) => { const r = SAFE[kind]; return "max" in r ? c > r.max : c < r.min; };
const qty = (milli: number, uom: string) => fmtQty(milli, uom);

export default function Advisor() {
  const { can } = useAuth();
  const today = businessDayNow();
  const [tab, setTab] = useState<Tab>("Scorecard");
  const [days, setDays] = useState(30);
  const from = addDays(today, -(days - 1)), to = today;
  return (
    <>
      <PageHeader title="Business advisor" sub="Prices from real costs, the numbers that decide profit, food safety, and a playbook of dos and don'ts" />
      <div className="card toolbar">
        <div className="tabs" role="tablist" aria-label="Advisor sections">
          {TABS.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? "btn-p" : undefined} onClick={() => setTab(t)}>{t}</button>)}
        </div>
        {(tab === "Scorecard" || tab === "Pricing") && (
          <div className="presets" aria-label="Period">
            {[[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"]].map(([n, l]) => <button key={n} type="button" className={days === n ? "btn-p" : undefined} onClick={() => setDays(n as number)}>{l}</button>)}
          </div>
        )}
      </div>
      {tab === "Scorecard" && <ScorecardTab from={from} to={to} setTab={setTab} />}
      {tab === "Pricing" && <PricingTab from={from} to={to} />}
      {tab === "Costs and stock" && <CostsStockTab />}
      {tab === "Food safety" && <SafetyTab />}
      {tab === "Playbook" && <PlaybookTab />}
      {tab === "Setup" && <SetupTab canEdit={can("billing.config")} />}
    </>
  );
}

function ScorecardTab({ from, to, setTab }: { from: string; to: string; setTab: (t: Tab) => void }) {
  const { data: d, error, loading } = useFetch<Scorecard>(`/advisor/scorecard?from=${from}&to=${to}`);
  if (!d) return <Loading error={error} loading={loading} />;
  return (
    <>
      <section className="grid kpis sec">
        <KpiCard variant="hi" label="Net sales" value={rupees(d.netSalesPaise)} note={`${d.bills} bills in ${d.days} days`} />
        <KpiCard label="Average bill" value={rupees(d.avgBillPaise)} />
        <KpiCard label="Sales per day vs break-even" value={`${rupees(d.avgSalesPerDayPaise)} / ${d.breakEvenSalesPerDayPaise === null ? "?" : rupees(d.breakEvenSalesPerDayPaise)}`} note={d.breakEvenNote} />
        <KpiCard label="Numbers needing attention" value={d.attention} note={d.attention === 0 ? "Nothing is off target" : "see below"} />
      </section>
      {d.unclassifiedExpenses.length > 0 && (
        <Notice kind="warn">Some expenses are not classified yet ({d.unclassifiedExpenses.map((e) => e.category).join(", ")}), so labour, rent, prime cost and profit cannot be shown. <button type="button" onClick={() => setTab("Setup")}>Classify them</button></Notice>
      )}
      <div className="grid cols3">
        {d.kpis.map((k) => {
          const [tone, icon, text] = STATUS[k.status];
          return (
            <div key={k.key} className="card" aria-label={k.label}>
              <h2>{k.label}</h2>
              <div className="v" style={{ fontSize: 26, fontWeight: 700 }}>{k.valueText}</div>
              <p className="sub">Goal: {k.targetText}</p>
              <p><Chip tone={tone} icon={icon} text={text} /></p>
              <p className="sub">{k.why}</p>
              {(k.status !== "ok") && <p><b>{k.status === "unknown" ? "To see this: " : "What to do: "}</b>{k.action}</p>}
            </div>
          );
        })}
      </div>
      <p className="sub sec">Targets are common rules of thumb. The owners can change them in Setup. Profit here is an estimate: it is only as complete as the expenses you record.</p>
    </>
  );
}

function PricingTab({ from, to }: { from: string; to: string }) {
  const { data: d, error, loading } = useFetch<Pricing>(`/advisor/pricing?from=${from}&to=${to}`);
  if (!d) return <Loading error={error} loading={loading} />;
  const order = { loss: 0, high_cost: 1, cost_unknown: 2, ok: 3 } as const;
  const items = [...d.items].sort((a, b) => order[a.status] - order[b.status] || b.orders - a.orders);
  return (
    <>
      <section className="grid kpis sec">
        <KpiCard label="Items priced too low" value={d.totals.priceProblems} note={`food cost above ${pct(d.targetFoodCostBp)}`} />
        <KpiCard label="Items with unknown cost" value={d.totals.costUnknown} note="need a recipe or received stock" />
        <KpiCard variant="hi" label="Extra profit if repriced" value={rupees(d.totals.extraProfitIfRepricedPaise)} note="at the same sales, in this period" />
      </section>
      <Card title="Price every item from its real cost">
        <p className="sub">{d.note}</p>
        <Tbl head={["Item", "Sold as", "Cost", "Price now", "Food cost", "Margin", "Status", "Suggested price", "Orders", "Menu role"]} num={[2, 3, 4, 5, 7, 8]} empty="No items on the counter yet."
          rows={items.map((i) => {
            const [tone, icon, text] = PRICE_CHIP[i.status];
            return [<span key="n"><b>{i.name}</b><div className="sub" style={{ maxWidth: 420, whiteSpace: "normal" }}>{i.advice}</div></span>, i.soldAs, i.costPaise === null ? "?" : rupees(i.costPaise), i.pricePaise === null ? "not set" : rupees(i.pricePaise),
              i.foodCostBp === null ? "?" : pct(i.foodCostBp), i.marginPaise === null ? "?" : rupees(i.marginPaise), <Chip key="s" tone={tone} icon={icon} text={text} />,
              i.suggestedPricePaise === null ? "—" : rupees(i.suggestedPricePaise), i.orders, CLASS_NAME[i.menuClass]];
          })} />
        {!d.menuEngineeringReady && <p className="sub">Menu roles (Star, Plowhorse, Puzzle, Dog) appear once there are at least 20 orders across 3 or more items with known cost.</p>}
        <details><summary>What do the menu roles mean?</summary>
          <p><b>Star</b>: popular and profitable, so promote it. <b>Plowhorse</b>: popular but low profit per order, so raise the price slightly or cut the cost. <b>Puzzle</b>: profitable but slow, so promote it. <b>Dog</b>: slow and low profit, so rework or remove it.</p>
        </details>
        <p className="sub">The suggested price changes nothing by itself. To change a price, use Menu and billing (another owner approves it).</p>
      </Card>
    </>
  );
}

function CostsStockTab() {
  const costs = useFetch<{ note: string; items: CostItem[] }>("/advisor/costs");
  const stock = useFetch<{ note: string; items: StockItem[] }>("/advisor/stock");
  const sCls: Record<string, [string, string, string]> = { out: ["bad", "✕", "Out of stock"], reorder: ["warn", "⚠", "Order now"], expiry_risk: ["warn", "⏳", "May expire"], no_usage: ["lav", "–", "Not used"], ok: ["ok", "✓", "Enough"] };
  return (
    <>
      <Card title="Supplier price changes">
        <Loading error={costs.error} loading={costs.loading} />
        {costs.data && <>
          <p className="sub">{costs.data.note}</p>
          <Tbl head={["Item", "Last delivery", "Before that", "Change", "Dishes it affects", "What to do"]} num={[1, 2, 3]} empty="Needs at least two deliveries of an item to compare."
            rows={costs.data.items.map((c) => [c.name, rupees(c.latestUnitPaise), rupees(c.previousUnitPaise), <Chip key="c" tone={c.status === "up" ? "bad" : c.status === "down" ? "ok" : "lav"} icon={c.status === "up" ? "▲" : c.status === "down" ? "▼" : "="} text={`${(c.changeBp / 100).toFixed(1)}%`} />,
              c.affectsDishes.join(", ") || "—", <span key="a" className="sub" style={{ whiteSpace: "normal" }}>{c.advice}</span>])} />
        </>}
      </Card>
      <Card title="Stock planning: what to order and what may spoil">
        <Loading error={stock.error} loading={stock.loading} />
        {stock.data && <>
          <p className="sub">{stock.data.note}</p>
          <Tbl head={["Item", "On hand", "Used per day", "Days left", "Minimum now", "Suggested minimum", "Status", "What to do"]} num={[1, 2, 3, 4, 5]} empty="No stocked items yet."
            rows={stock.data.items.map((s) => { const [t, i, x] = sCls[s.status] ?? sCls.ok!; return [s.name, qty(s.onHandMilli, s.uom), s.usedPerDayMilli ? qty(s.usedPerDayMilli, s.uom) : "—", s.daysOfCover ?? "—",
              <span key="m">{qty(s.minimumMilli, s.uom)}{s.minimumLooksWrong && <span className="chip warn" style={{ marginLeft: 6 }}><span aria-hidden="true">⚠</span> check</span>}</span>,
              s.suggestedMinimumMilli === null ? "—" : qty(s.suggestedMinimumMilli, s.uom), <Chip key="s" tone={t} icon={i} text={x} />, <span key="a" className="sub" style={{ whiteSpace: "normal" }}>{s.advice}</span>]; })} />
        </>}
      </Card>
    </>
  );
}

function SafetyTab() {
  const { can } = useAuth();
  const { data: d, error, loading, reload } = useFetch<Safety>("/safety/today", 30000);
  const [msg, setMsg] = useState<{ kind: "ok" | "bad" | "warn"; text: string } | null>(null);
  const [t, setT] = useState({ kind: "chiller" as keyof typeof SAFE, place: "", reading: "", action: "" });
  const [lic, setLic] = useState({ name: "", number: "", authority: "", expiresOn: "" });
  const [rd, setRd] = useState<Record<string, { reading: string; action: string }>>({});
  const reading = t.reading.trim() === "" ? null : Number(t.reading);
  const bad = reading !== null && Number.isFinite(reading) && outOfRange(t.kind, reading);
  const run = async (fn: () => Promise<{ message?: string; inRange?: boolean } | void>, okText: string) => {
    try { const r = await fn(); setMsg(r && r.inRange === false ? { kind: "warn", text: "Recorded as OUT OF RANGE. Act on it now." } : { kind: "ok", text: okText }); await reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); }
  };
  if (!d) return <Loading error={error} loading={loading} />;
  const sec = (name: string, label: string) => {
    const items = d.items.filter((i) => i.section === name);
    return (
      <Card title={label}>
        {items.map((i) => (
          <div key={i.key} className="appr">
            <span>{i.done ? <Chip tone="ok" icon="✓" text="Done" /> : <Chip tone="lav" icon="○" text="To do" />} {i.label}
              {i.done && <span className="sub"> · {i.doneBy}, {hhmm(i.doneAt!)}{i.readingC !== null ? `, ${i.readingC} °C` : ""}</span>}</span>
            {!i.done && !i.needsReading && <button type="button" onClick={() => void run(() => api("POST", "/safety/checklist", { itemKey: i.key }), "Ticked.")} aria-label={`Done: ${i.label}`}>Done</button>}
            {!i.done && i.needsReading && (
              <span className="row">
                <Field label="°C"><input inputMode="decimal" aria-label={`Reading for ${i.label}`} style={{ width: 90 }} value={rd[i.key]?.reading ?? ""} onChange={(e) => setRd({ ...rd, [i.key]: { reading: e.target.value, action: rd[i.key]?.action ?? "" } })} /></Field>
                {rd[i.key]?.reading && Number.isFinite(Number(rd[i.key]!.reading)) && outOfRange(i.key.includes("chiller") ? "chiller" : i.key.includes("freezer") ? "freezer" : "hot_hold", Number(rd[i.key]!.reading)) && (
                  <Field label="Out of range: what did you do?"><input value={rd[i.key]?.action ?? ""} onChange={(e) => setRd({ ...rd, [i.key]: { reading: rd[i.key]!.reading, action: e.target.value } })} /></Field>)}
                <button type="button" disabled={!rd[i.key]?.reading} onClick={() => void run(() => api("POST", "/safety/checklist", { itemKey: i.key, readingC: Number(rd[i.key]!.reading), actionTaken: rd[i.key]?.action || undefined }), "Recorded.")}>Record</button>
              </span>
            )}
          </div>
        ))}
      </Card>
    );
  };
  return (
    <>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {d.problems.length > 0 && <div className="card sec" role="alert"><h2>Needs action</h2>{d.problems.map((p) => <p key={p}><Chip tone="bad" icon="✕" text="Act now" /> {p}</p>)}</div>}
      {d.notes.map((n) => <Notice key={n} kind="warn">{n}</Notice>)}
      <section className="grid kpis sec">
        <KpiCard variant="hi" label="Today's routine" value={`${d.dailyDone} / ${d.dailyTotal}`} note="opening, during the day and closing" />
        <KpiCard label="Temperature readings today" value={d.temps.length} note={d.temps.length === 0 ? "none yet: record at least morning and evening" : `${d.temps.filter((x) => !x.inRange).length} out of range`} />
      </section>
      <Card title="Record a temperature">
        <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api("POST", "/safety/temperature", { kind: t.kind, place: t.place, readingC: reading, actionTaken: t.action || undefined }), "Recorded.").then(() => setT({ ...t, reading: "", action: "" })); }}>
          <Field label="What"><select value={t.kind} onChange={(e) => setT({ ...t, kind: e.target.value as keyof typeof SAFE })}>{Object.entries(SAFE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
          <Field label="Which one (e.g. Chiller 1)"><input value={t.place} onChange={(e) => setT({ ...t, place: e.target.value })} /></Field>
          <Field label="Reading (°C)"><input inputMode="decimal" value={t.reading} onChange={(e) => setT({ ...t, reading: e.target.value })} /></Field>
          {bad && <Field label="Out of range: what did you do?"><input value={t.action} onChange={(e) => setT({ ...t, action: e.target.value })} placeholder="moved stock, called repair, discarded..." /></Field>}
          <button type="submit" className="btn-p" disabled={!t.place.trim() || reading === null || !Number.isFinite(reading) || (bad && !t.action.trim())}>Record</button>
        </form>
        {bad && <p className="chip bad"><span aria-hidden="true">✕</span> {SAFE[t.kind].label}. Take action now and write what you did.</p>}
        <Tbl head={["Time", "What", "Which", "Reading", "Result", "Action", "By"]} num={[3]} empty="No readings yet today." rows={d.temps.map((x) => [hhmm(x.at), x.kind.replace("_", " "), x.place, `${x.readingC} °C`, x.inRange ? <Chip key="o" tone="ok" icon="✓" text="OK" /> : <Chip key="b" tone="bad" icon="✕" text="Out of range" />, x.actionTaken ?? "", x.by])} />
      </Card>
      {sec("opening", "Opening checklist")}
      {sec("during", "During the day")}
      {sec("closing", "Closing checklist")}
      {sec("weekly", "Weekly")}
      {sec("monthly", "Monthly")}
      <Card title="Licences and permits">
        <Tbl head={["Licence", "Number", "Issued by", "Expires", "Status"]} empty="No licences recorded yet." rows={d.licences.map((l) => [l.name, l.number, l.authority ?? "", l.expiresOn,
          l.status === "valid" ? <Chip key="s" tone="ok" icon="✓" text={`Valid, ${l.daysLeft} days left`} /> : l.status === "expiring" ? <Chip key="s" tone="warn" icon="⚠" text={`Expires in ${l.daysLeft} days`} /> : <Chip key="s" tone="bad" icon="✕" text="EXPIRED" />])} />
        {can("billing.config") && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void run(() => api("POST", "/safety/licences", { name: lic.name, number: lic.number, authority: lic.authority || undefined, expiresOn: lic.expiresOn }), "Licence recorded.").then(() => setLic({ name: "", number: "", authority: "", expiresOn: "" })); }}>
            <Field label="Licence (e.g. FSSAI licence)"><input value={lic.name} onChange={(e) => setLic({ ...lic, name: e.target.value })} /></Field>
            <Field label="Number"><input value={lic.number} onChange={(e) => setLic({ ...lic, number: e.target.value })} /></Field>
            <Field label="Issued by"><input value={lic.authority} onChange={(e) => setLic({ ...lic, authority: e.target.value })} /></Field>
            <Field label="Expires on"><input type="date" value={lic.expiresOn} onChange={(e) => setLic({ ...lic, expiresOn: e.target.value })} /></Field>
            <button type="submit" disabled={!lic.name.trim() || !lic.number.trim() || !lic.expiresOn}>Add licence</button>
          </form>
        )}
        <p className="sub">To renew, add the licence again with the new expiry date. The old record stays as history.</p>
      </Card>
    </>
  );
}

function PlaybookTab() {
  const { data, error, loading } = useFetch<{ note: string; sections: Section[] }>("/playbook");
  const [q, setQ] = useState("");
  if (!data) return <Loading error={error} loading={loading} />;
  const match = (s: Section) => !q.trim() || JSON.stringify(s).toLowerCase().includes(q.trim().toLowerCase());
  const list = (items: string[], mark: string, tone: string) => <ul className="plist">{items.map((x) => <li key={x}><span className={tone} aria-hidden="true">{mark}</span> {x}</li>)}</ul>;
  return (
    <>
      <Notice kind="warn">{data.note}</Notice>
      <div className="row"><Field label="Search the playbook"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. temperature, discount, FIFO" /></Field></div>
      {data.sections.filter(match).map((s, i) => (
        <details key={s.id} className="card sec" open={i === 0 && !q}>
          <summary><b>{s.icon} {s.title}</b> <span className="sub">{s.summary}</span></summary>
          <div className="grid cols3">
            <div><h2>Do</h2>{list(s.dos, "✓", "ok")}</div>
            <div><h2>Do not</h2>{list(s.donts, "✕", "bad")}</div>
            <div>
              {s.mistakes && <><h2>Common mistakes of new owners</h2>{list(s.mistakes, "⚠", "warn")}</>}
              {s.rules && <><h2>Rules and formulas</h2><ul className="plist">{s.rules.map((r) => <li key={r.name}><b>{r.name}:</b> {r.rule}</li>)}</ul></>}
              <h2>How this system helps</h2>{list(s.howSystemHelps, "→", "lav")}
              {s.verify && <div className="banner"><b>Verify locally:</b><ul className="plist">{s.verify.map((v) => <li key={v}>{v}</li>)}</ul></div>}
            </div>
          </div>
        </details>
      ))}
      {data.sections.filter(match).length === 0 && <p className="sub">Nothing matches “{q}”.</p>}
    </>
  );
}

function SetupTab({ canEdit }: { canEdit: boolean }) {
  const { data, error, loading, reload } = useFetch<Targets>("/advisor/targets");
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [edit, setEdit] = useState<Record<string, { v: string; reason: string }>>({});
  if (!data) return <Loading error={error} loading={loading} />;
  const show = (t: Targets["targets"][number]) => (t.unit === "bp" ? String(t.value / 100) : t.unit === "paise" ? String(t.value / 100) : String(t.value));
  const save = async (t: Targets["targets"][number]) => {
    const e = edit[t.key]!;
    const n = t.unit === "days" ? Number(e.v) : t.unit === "paise" ? parseRupees(e.v) : Number(e.v) * 100;
    try { await api("POST", "/advisor/targets", { key: t.key, value: t.unit === "bp" ? Math.round(n as number) : t.unit === "paise" ? n : Math.round(n as number), reason: e.reason }); setMsg({ kind: "ok", text: "Target saved." }); setEdit({ ...edit, [t.key]: undefined as never }); await reload(); }
    catch (er) { setMsg({ kind: "bad", text: errText(er) }); }
  };
  return (
    <>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <Card title="Targets">
        <p className="sub">These start as common rules of thumb for food businesses, not rules. The owners confirm or change them; each change is kept with a reason.</p>
        {data.targets.map((t) => (
          <div key={t.key} className="appr">
            <div style={{ flex: "1 1 320px" }}>
              <b>{t.label}</b> {t.isDefault ? <Chip tone="lav" icon="–" text="starting guide" /> : <Chip tone="ok" icon="✓" text={`set by ${t.setBy}`} />}
              <div className="sub">{t.guideline}</div>
            </div>
            <div className="row">
              <Field label={t.unit === "bp" ? "Percent" : t.unit === "paise" ? "Rupees" : "Days"}><input inputMode="decimal" style={{ width: 100 }} disabled={!canEdit} value={edit[t.key]?.v ?? show(t)} onChange={(e) => setEdit({ ...edit, [t.key]: { v: e.target.value, reason: edit[t.key]?.reason ?? "" } })} /></Field>
              {canEdit && edit[t.key] && <><Field label="Reason"><input value={edit[t.key]!.reason} onChange={(e) => setEdit({ ...edit, [t.key]: { ...edit[t.key]!, reason: e.target.value } })} /></Field>
                <button type="button" className="btn-p" disabled={!edit[t.key]!.reason.trim()} onClick={() => void save(t)}>Save</button></>}
            </div>
          </div>
        ))}
      </Card>
      <Card title="What kind of cost is each expense?">
        <p className="sub">Labour, rent and profit figures need each expense category to be classified. A suggestion is shown, but nothing counts until an owner confirms it.</p>
        <Tbl head={["Expense category", "Suggested", "Class"]} empty="No expenses recorded yet." rows={data.expenseClasses.map((c) => [c.category, c.suggested ?? "—",
          <select key="s" aria-label={`Class for ${c.category}`} disabled={!canEdit} value={c.class ?? ""} onChange={(e) => void (async () => { try { await api("POST", "/advisor/expense-classes", { category: c.category, class: e.target.value }); setMsg({ kind: "ok", text: "Saved." }); await reload(); } catch (er) { setMsg({ kind: "bad", text: errText(er) }); } })()}>
            <option value="" disabled>Choose…</option>{["labour", "rent", "utilities", "marketing", "packaging", "maintenance", "admin_licences", "other"].map((k) => <option key={k} value={k}>{k.replace("_", " ")}</option>)}
          </select>])} />
      </Card>
    </>
  );
}

