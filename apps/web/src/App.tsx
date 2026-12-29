import { Boundary } from "./components/Boundary";
import { type ReactElement, useEffect, useRef } from "react";
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "./auth";
import { Sidebar } from "./components/Sidebar";
import Approvals from "./pages/Approvals";
import Audit from "./pages/Audit";
import ComingSoon from "./pages/ComingSoon";
import Dashboard from "./pages/Dashboard";
import EndOfDay from "./pages/EndOfDay";
import Staff from "./pages/Staff";
import { ActingGate } from "./components/ActingGate";
import Finance from "./pages/Finance";
import Inventory from "./pages/Inventory";
import Login from "./pages/Login";
import Menu from "./pages/Menu";
import Pos from "./pages/Pos";
import Purchasing from "./pages/Purchasing";
import Reports from "./pages/Reports";
import Analysis from "./pages/Analysis";
import Advisor from "./pages/Advisor";
import SafetyCheck from "./pages/SafetyCheck";
import TableOrder from "./pages/TableOrder";
import OrderSetup from "./pages/OrderSetup";
import Orders from "./pages/Orders";
import { DayBar } from "./components/DayBar";
import { Locked } from "./components/Locked";
import { DayProvider, useAccess, useDay, useFrontline } from "./day";
import { landing } from "./flow";
import { SECTIONS } from "./sections";
import { useTableLabels } from "./useTableLabels";
import { useTheme } from "./useTheme";

const PAGES: Record<string, () => ReactElement | null> = {
  "/": Dashboard, "/pos": Pos, "/orders": Orders, "/connections": OrderSetup, "/inventory": Inventory, "/finance": Finance, "/purchasing": Purchasing, "/reports": Reports, "/analysis": Analysis, "/advisor": Advisor, "/safety-check": SafetyCheck, "/end-of-day": EndOfDay, "/staff": Staff, "/menu": Menu, "/approvals": Approvals, "/audit": Audit,
};

/** Once per sign-in, send the person to the screen the day needs next (opening checks first thing). */
function Landing({ children }: { children: ReactElement }) {
  const { day } = useDay();
  const { can } = useAuth();
  const loc = useLocation();
  const nav = useNavigate();
  const landed = useRef(false);
  const frontline = useFrontline();
  useEffect(() => {
    if (landed.current || !day) return;
    landed.current = true;
    // only from the default entry point; a typed or bookmarked address is left alone (a locked one explains itself)
    if (loc.pathname === "/") {
      const to = landing(day, can, SECTIONS, { frontline });
      if (to !== "/") nav(to, { replace: true });
    }
  }, [day, can, loc.pathname, nav]);
  return children;
}

/** Shows the screen only when the day's stage allows it; otherwise says why and where to go. */
function Gate({ path, children }: { path: string; children: ReactElement }) {
  const a = useAccess()(path);
  if (a.mode === "open") return children;
  return <Locked path={path} reason={a.reason} hidden={a.mode === "hidden"} />;
}

function Layout() {
  const theme = useTheme();
  useTableLabels();
  const { me, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="center" role="status">Loading…</div>;
  if (!me) return <Login />;
  const wrap = (el: ReactElement) => (me.roles.includes("super_admin") ? <ActingGate>{el}</ActingGate> : el);
  // second-monitor window: /orders?station=orders shows only that screen, full width, and unlocks itself when the day reaches it
  const station = new URLSearchParams(loc.search).get("station");
  if (station === "orders" || station === "pos") {
    const path = station === "orders" ? "/orders" : "/pos";
    const Page = PAGES[path]!;
    return wrap(<DayProvider><div className="station"><DayBar /><main><Gate path={path}><Page /></Gate></main></div></DayProvider>);
  }
  return wrap(<DayProvider><Landing><>
    <a className="skip" href="#main">Skip to the main content</a>
    <PageTitle />
    <div className="shell">
      <Sidebar theme={theme} />
      <main id="main" tabIndex={-1}>
        <DayBar />
        <Boundary key={loc.pathname}><Outlet /></Boundary>
      </main>
    </div></></Landing></DayProvider>);
}

export default function App() {
  const { can } = useAuth();
  return (
    <Routes>
      <Route path="/t/:token" element={<TableOrder />} />
      <Route element={<Layout />}>
        {SECTIONS.map((s) => {
          const Page = PAGES[s.path];
          return (
            <Route key={s.path} path={s.path} index={s.path === "/"}
              element={!can(...s.perms) ? <NoAccess /> : s.built && Page ? <Gate path={s.path}><Page /></Gate> : <ComingSoon path={s.path} />} />
          );
        })}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

/** Puts the current screen's name in the browser tab and tells screen readers the screen has changed. */
function PageTitle() {
  const loc = useLocation();
  const s = SECTIONS.find((x) => x.path === loc.pathname);
  useEffect(() => {
    document.title = s ? `${s.label} · Moon :11 Cafe` : "Moon :11 Cafe";
    const m = document.getElementById("main");
    if (m && !document.activeElement?.closest("main")) m.focus({ preventScroll: true });
  }, [s]);
  return null;
}

function NoAccess() {
  return (
    <>
      <header className="top"><div><h1>No access</h1></div></header>
      <div className="card"><span className="chip bad"><span aria-hidden="true">⛔</span> Your role cannot open this page</span></div>
    </>
  );
}
