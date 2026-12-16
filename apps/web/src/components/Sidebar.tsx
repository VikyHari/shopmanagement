import { Icon } from "./Icon";
import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../auth";
import { useAccess, useDay, useFrontline } from "../day";
import { SignOutDialog } from "./SignOutDialog";
import { SECTIONS } from "../sections";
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
        <div className="brand logo"><img src="/logo-cream.png" alt="BITE ARENA: play, eat, repeat" /></div>
        <button type="button" className="menu-btn" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen(!open)}>{open ? "✕ Close" : "☰ Menu"}</button>
      </div>
      <div className="side-body" id="main-nav">
      <nav className="nav" aria-label="Main" onClick={() => setOpen(false)}>
        {SECTIONS.filter((s) => s.built && can(...s.perms)).map((s) => {
          const a = check(s.path);
          if (a.mode === "hidden") return null; // owner screens are not even listed while the day is running on this login
          if (a.mode === "locked") return <span key={s.path} className="locked" aria-disabled="true" title={a.reason}><Icon name="lock" /> {s.label}</span>;
          return (
            <NavLink key={s.path} to={s.path} end={s.path === "/"} className={day && day.next.path === s.path ? "next" : undefined}>
              <Icon name={s.path} /> {s.label}{day && day.next.path === s.path && day.phase !== "closed" && <span className="nexttag"> next</span>}
            </NavLink>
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
