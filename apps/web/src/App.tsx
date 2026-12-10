import type { ReactElement } from "react";
import { Navigate, Outlet, Route, Routes, useLocation } from "react-router-dom";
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
import SafetyCheck from "./pages/SafetyCheck";
import TableOrder from "./pages/TableOrder";
import OrderSetup from "./pages/OrderSetup";
import Orders from "./pages/Orders";
import { useFetch } from "./api";
import { SECTIONS } from "./sections";
import { useTheme } from "./useTheme";

const PAGES: Record<string, () => ReactElement | null> = {
  "/": Dashboard, "/pos": Pos, "/orders": Orders, "/connections": OrderSetup, "/inventory": Inventory, "/finance": Finance, "/purchasing": Purchasing, "/reports": Reports, "/analysis": Analysis, "/advisor": Advisor, "/safety-check": SafetyCheck, "/menu": Menu, "/approvals": Approvals, "/audit": Audit,
};

let sentToSafety: string | null = null;
/** After sign-in, show the safety and opening check first when anything is open or unsafe. Once per sign-in. */
function SafetyFirst({ id, children }: { id: string; children: ReactElement }) {
  const loc = useLocation();
  const st = useFetch<{ issues: unknown[] }>(sentToSafety === id ? null : "/safety/status");
  if (sentToSafety !== id && st.data) {
    sentToSafety = id;
    if (st.data.issues.length > 0 && loc.pathname !== "/safety-check") return <Navigate to="/safety-check" replace />;
  }
  return children;
}

function Layout() {
  const theme = useTheme();
  const { me, ready } = useAuth();
  if (!ready) return <div className="center" role="status">Loading…</div>;
  if (!me) { sentToSafety = null; return <Login />; }
  return (<SafetyFirst id={me.id}>
    <div className="shell">
      <Sidebar theme={theme} />
      <main>
        <Outlet />
      </main>
    </div></SafetyFirst>
  );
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
