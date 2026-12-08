import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useAuth } from "../auth";
import { SECTIONS } from "../sections";
import type { Theme } from "../useTheme";

export function Sidebar({ theme }: { theme: { theme: Theme; toggle: () => void } }) {
  const { me, can, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  return (
    <aside className={`side${open ? " open" : ""}`}>
      <div className="side-top">
        <div className="brand"><i aria-hidden="true" /> CIPL Outlet</div>
        <button type="button" className="menu-btn" aria-expanded={open} aria-controls="main-nav" onClick={() => setOpen(!open)}>{open ? "✕ Close" : "☰ Menu"}</button>
      </div>
      <div className="side-body" id="main-nav">
      <nav className="nav" aria-label="Main" onClick={() => setOpen(false)}>
        {SECTIONS.filter((s) => can(...s.perms)).map((s) => (
          <NavLink key={s.path} to={s.path} end={s.path === "/"}>
            <span aria-hidden="true">{s.icon}</span> {s.label}
          </NavLink>
        ))}
      </nav>
      <div className="side-foot">
        <div className="who">{me?.fullName}<br /><span className="sub">{me?.roles.join(", ").replaceAll("_", " ")}</span></div>
        <button type="button" className="btn-s" onClick={theme.toggle} aria-pressed={theme.theme === "light"}>
          {theme.theme === "dark" ? "Switch to light" : "Switch to dark"}
        </button>
        <button type="button" onClick={() => void signOut()}>Sign out</button>
      </div>
      </div>
    </aside>
  );
}
