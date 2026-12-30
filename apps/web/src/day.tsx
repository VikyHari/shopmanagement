import { type ReactNode, createContext, useContext, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useFetch } from "./api";
import { useAuth } from "./auth";
import { type Access, type DayStatus, access } from "./flow";

interface DayState { day: DayStatus | null; reload: () => Promise<void> }
const Ctx = createContext<DayState>({ day: null, reload: async () => {} });

/** The stage the day is in, refreshed every few seconds and whenever the person moves to another screen. */
export function DayProvider({ children }: { children: ReactNode }) {
  const st = useFetch<DayStatus>("/day/status", 15000);
  const { pathname } = useLocation();
  const { reload } = st;
  useEffect(() => { void reload(); }, [pathname, reload]);
  const day = st.data && typeof st.data === "object" && "phase" in st.data ? st.data : null;
  return <Ctx.Provider value={{ day, reload: async () => { await reload(); } }}>{children}</Ctx.Provider>;
}

export const useDay = () => useContext(Ctx);

const TILL_RIGHTS = new Set(["outward.request", "catalog.view", "pos.sell", "reports.own_shift", "approval.request", "stock.count", "cash.close"]);

/** A till login: everything it may do is within the cashier's rights, so it holds no owner, stock, finance or approval rights. */
export function useFrontline(): boolean {
  const { me } = useAuth();
  return !!me && me.permissions.length > 0 && me.permissions.every((p) => TILL_RIGHTS.has(p));
}

/** Is this screen open for this person right now? */
export function useAccess(): (path: string) => Access {
  const { day } = useDay();
  const frontline = useFrontline();
  return (path) => access(path, day, { frontline });
}
