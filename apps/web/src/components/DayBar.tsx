import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useAccess, useDay } from "../day";
import { SECTIONS } from "../sections";

const SHORT: Record<string, string> = {
  open_checks: "Opening checks", start_day: "Start the day", trading: "Trading", close_checks: "Closing checks", close_cash: "Close the register", verify: "Owner verifies",
};

/** The whole day in one strip: what is done, what is happening now, and the one thing to do next. */
export function DayBar() {
  const { day } = useDay();
  const check = useAccess();
  const { can } = useAuth();
  if (!day) return null;
  const sec = SECTIONS.find((s) => s.path === day.next.path);
  const canGo = !!sec && can(...sec.perms) && check(day.next.path).mode === "open";
  return (
    <section className="daybar" aria-label="Today's flow">
      <ol>
        {day.steps.map((s) => (
          <li key={s.key} className={s.state} aria-current={s.state === "current" ? "step" : undefined}>
            <span aria-hidden="true">{s.state === "done" ? "✓" : s.state === "current" ? "▶" : "○"}</span> {SHORT[s.key] ?? s.label}
            <span className="sub"> {s.detail}</span>
          </li>
        ))}
      </ol>
      {(day.inCharge || day.operator) && <p className="sub">In charge today: <b>{day.inCharge?.name ?? day.operator?.name}</b></p>}
      <p className="nextline">
        <b>Next:</b> {canGo ? <Link to={day.next.path}>{day.next.label}</Link> : <span>{day.next.label}</span>} <span className="sub">{day.next.why}</span>
        {can("pos.sell") && (day.phase === "ready" || day.phase === "trading") && (
          <span className="sub"> · Two monitors: <a href="/orders?station=orders" target="_blank" rel="noopener">open the second-monitor window</a> (it shows the order list), then drag it to the other screen.</span>
        )}
      </p>
    </section>
  );
}
