import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useDay } from "../day";
import { access } from "../flow";
import { SECTIONS } from "../sections";

/** Shown in place of a screen that is not needed right now. It always says why, and where to go instead. */
export function Locked({ path, reason, hidden }: { path: string; reason: string; hidden: boolean }) {
  const { day } = useDay();
  const { can } = useAuth();
  const next = day?.next;
  const sec = next ? SECTIONS.find((s) => s.path === next.path) : undefined;
  const go = next && sec && can(...sec.perms) && access(next.path, day).mode === "open" && next.path !== path;
  return (
    <>
      <header className="top"><div><h1>{hidden ? "Owner screens are closed" : "Locked for now"}</h1><div className="sub">{SECTIONS.find((s) => s.path === path)?.label}</div></div></header>
      <div className="card" role="status">
        <p><span className="chip warn"><span aria-hidden="true">🔒</span> {hidden ? "Closed during the day" : "Not needed yet"}</span></p>
        <p>{reason}</p>
        {go && <p><Link className="btn-p" to={next!.path}>Go to: {next!.label}</Link></p>}
      </div>
    </>
  );
}
