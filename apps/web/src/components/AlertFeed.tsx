import { Link } from "react-router-dom";
import { useFetch } from "../api";
import { StatusChip } from "./StatusChip";
import { Loading } from "./ui";

interface Alert { id: string; severity: "critical" | "warning" | "info"; category: string; title: string; detail: string; sourceType: string; sourceId: string | null; nextAction: string; link: string }
interface Feed { day: string; alerts: Alert[]; counts: { critical: number; warning: number; info: number }; notCovered: string[] }
const CHIP = { critical: ["bad", "✕", "Critical"], warning: ["warn", "⚠", "Check"], info: ["lav", "ℹ", "Note"] } as const;

/** One list of what needs attention now. Read-only: each alert names its source and the safe next step, and links to where to act. */
export function AlertFeed({ limit }: { limit?: number }) {
  const { data, error, loading } = useFetch<Feed>("/alerts", 30000);
  if (!data) return <Loading error={error} loading={loading} />;
  const list = limit ? data.alerts.slice(0, limit) : data.alerts;
  return (
    <div className="card sec" aria-label="Alerts">
      <h2>Alerts {data.counts.critical > 0 && <StatusChip tone="bad" icon="✕" text={`${data.counts.critical} critical`} />} {data.counts.warning > 0 && <StatusChip tone="warn" icon="⚠" text={`${data.counts.warning} to check`} />}</h2>
      {data.alerts.length === 0 && <p className="sub">No alerts. This only reflects what has been recorded.</p>}
      {list.map((a) => {
        const [tone, icon, text] = CHIP[a.severity];
        return (
          <div key={a.id} className="appr">
            <div style={{ flex: "1 1 320px" }}>
              <StatusChip tone={tone} icon={icon} text={text} /> <b>{a.title}</b>
              <div className="sub">{a.detail}{a.sourceId ? ` · source: ${a.sourceType} ${a.sourceId.slice(0, 8)}` : ""}</div>
              <div><b>Next:</b> {a.nextAction}</div>
            </div>
            <Link to={a.link}>Open</Link>
          </div>
        );
      })}
      {limit && data.alerts.length > limit && <p className="sub">{data.alerts.length - limit} more on the Safety check and Analysis pages.</p>}
      {data.notCovered.length > 0 && <p className="sub">Not covered: {data.notCovered.join(" ")}</p>}
    </div>
  );
}
