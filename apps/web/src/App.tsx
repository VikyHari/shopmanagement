import type { ReactElement } from "react";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import { Sidebar } from "./components/Sidebar";
import Approvals from "./pages/Approvals";
import Audit from "./pages/Audit";
import ComingSoon from "./pages/ComingSoon";
import Dashboard from "./pages/Dashboard";
import Finance from "./pages/Finance";
import Inventory from "./pages/Inventory";
import Login from "./pages/Login";
import Menu from "./pages/Menu";
import Pos from "./pages/Pos";
import Purchasing from "./pages/Purchasing";
import Reports from "./pages/Reports";
import Analysis from "./pages/Analysis";
import Advisor from "./pages/Advisor";
import { SECTIONS } from "./sections";
import { useTheme } from "./useTheme";

const PAGES: Record<string, () => ReactElement | null> = {
  "/": Dashboard, "/pos": Pos, "/inventory": Inventory, "/finance": Finance, "/purchasing": Purchasing, "/reports": Reports, "/analysis": Analysis, "/advisor": Advisor, "/menu": Menu, "/approvals": Approvals, "/audit": Audit,
};

function Layout() {
  const theme = useTheme();
  const { me, ready } = useAuth();
  if (!ready) return <div className="center" role="status">Loading…</div>;
  if (!me) return <Login />;
  return (
    <div className="shell">
      <Sidebar theme={theme} />
      <main>
        <Outlet />
      </main>
    </div>
  );
}

export default function App() {
  const { can } = useAuth();
  return (
    <Routes>
      <Route element={<Layout />}>
        {SECTIONS.map((s) => {
          const Page = PAGES[s.path];
          return (
            <Route key={s.path} path={s.path} index={s.path === "/"}
              element={!can(...s.perms) ? <NoAccess /> : s.built && Page ? <Page /> : <ComingSoon path={s.path} />} />
          );
        })}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function NoAccess() {
  return (
    <>
      <header className="top"><div><h1>No access</h1></div></header>
      <div className="card"><span className="chip bad"><span aria-hidden="true">⛔</span> Your role cannot open this page</span></div>
    </>
  );
}
