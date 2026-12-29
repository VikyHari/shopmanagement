import { Icon } from "./Icon";
import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../auth";
import { useAccess, useDay, useFrontline } from "../day";
import { SignOutDialog } from "./SignOutDialog";
import { SECTIONS, type Section } from "../sections";

/** The menu is grouped by what you are doing. Stock and menu are in the order the goods really travel. */
const GROUPS: [string, string[]][] = [
  ["Today", ["/", "/safety-check", "/pos", "/orders", "/end-of-day"]],
  ["Stock and menu", ["/purchasing", "/inventory", "/menu"]],
  ["Money and reports", ["/finance", "/approvals", "/reports", "/analysis", "/advisor", "/ai"]],
  ["Shop settings", ["/connections", "/staff", "/audit"]],
];
const HINTS: Record<string, string> = { "/purchasing": "1 · Buy goods", "/inventory": "2 · On the shelf", "/menu": "3 · What you sell" };
import type { Theme } from "../useTheme";

export function Sidebar({ theme }: { theme: { theme: Theme; toggle: () => void } }) {
  const { me, can, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { day } = useDay();
  const check = useAccess();
  const frontline = useFrontline();
  return (
    <aside className={`side${open ? " open" : ""}`}>
      <div className="side-top">
        <div className="brand logo"><img src="/moon11-logo.png" alt="Moon :11 Cafe: Where Taste Meets Moonlight" /></div>
        <button type="button" className="menu-btn" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen(!open)}>{open ? "✕ Close" : "☰ Menu"}</button>
      </div>
      <div className="side-body" id="main-nav">
      <nav className="nav" aria-label="Main" onClick={() => setOpen(false)}>
        {GROUPS.map(([heading, paths]) => {
          const items = paths.map((p) => SECTIONS.find((s) => s.path === p)).filter((s): s is Section => !!s && s.built && can(...s.perms)).map((s) => ({ s, a: check(s.path) })).filter((x) => x.a.mode !== "hidden"); // owner screens are not even listed while the day is running on this login
          if (items.length === 0) return null;
          return (
            <div className="navgroup" key={heading} role="group" aria-label={heading}>
              <div className="navhead" aria-hidden="true">{heading}</div>
              {items.map(({ s, a }) => {
                const hint = HINTS[s.path];
                if (a.mode === "locked") return <span key={s.path} className="locked" aria-disabled="true" title={a.reason}><Icon name="lock" /> {s.label}</span>;
                return (
                  <NavLink key={s.path} to={s.path} end={s.path === "/"} className={day && day.next.path === s.path ? "next" : undefined}>
                    <Icon name={s.path} />
                    <span className="navtxt">{s.label}{hint && <span className="navhint">{hint}</span>}</span>
                    {day && day.next.path === s.path && day.phase !== "closed" && <span className="nexttag"> next</span>}
                  </NavLink>
                );
              })}
            </div>
          );
        })}
      </nav>
      <div className="side-foot">
        <div className="who">{me?.fullName}<br /><span className="sub">{me?.roles.join(", ").replaceAll("_", " ")}</span></div>
        <button type="button" className="btn-s" onClick={theme.toggle} aria-pressed={theme.theme === "light"}>
          {theme.theme === "dark" ? "Switch to light" : "Switch to dark"}
        </button>
        <button type="button" onClick={() => (frontline && day && day.phase !== "idle" && day.phase !== "closed" ? setLeaving(true) : void signOut())}>Sign out</button>
      </div>
      </div>
      {leaving && <SignOutDialog onClose={() => setLeaving(false)} />}
    </aside>
  );
}
