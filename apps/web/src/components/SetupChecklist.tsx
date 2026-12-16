import { Link } from "react-router-dom";
import { useFetch } from "../api";

interface Step { key: string; label: string; done: boolean; detail: string; link: string }
interface Setup { steps: Step[]; done: number; total: number }

/** "Get your shop ready": shows what is still to be entered. Disappears once everything is done. */
export function SetupChecklist() {
  const { data } = useFetch<Setup>("/setup/status", 60000);
  if (!data || data.done === data.total) return null;
  const pct = Math.round((data.done / data.total) * 100);
  return (
    <section className="card sec setup" aria-label="Get your shop ready">
      <h2>Get your shop ready · {data.done} of {data.total} done</h2>
      <div className="meter" role="progressbar" aria-valuemin={0} aria-valuemax={data.total} aria-valuenow={data.done} aria-label="Setup progress"><span style={{ width: `${pct}%` }} /></div>
      <ol>
        {data.steps.map((s) => (
          <li key={s.key} className={s.done ? "done" : undefined}>
            <span className="tick" aria-hidden="true">✓</span>
            <div><b>{s.label}</b> <span className="sr-only">{s.done ? "(done)" : "(not done yet)"}</span><div className="sub">{s.detail}</div></div>
            {!s.done && <Link className="go" to={s.link}>Do this</Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}
