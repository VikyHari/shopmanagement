import { type ReactNode, createContext, useContext, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useFetch } from "./api";
import type { DayStatus } from "./flow";

interface DayState { day: DayStatus | null; reload: () => Promise<void> }
const Ctx = createContext<DayState>({ day: null, reload: async () => {} });

/** The stage the day is in, refreshed every few seconds and whenever the person moves to another screen. */
export function DayProvider({ children }: { children: ReactNode }) {
  const st = useFetch<DayStatus>("/day/status", 8000);
  const { pathname } = useLocation();
  const { reload } = st;
  useEffect(() => { void reload(); }, [pathname, reload]);
  const day = st.data && typeof st.data === "object" && "phase" in st.data ? st.data : null;
  return <Ctx.Provider value={{ day, reload: async () => { await reload(); } }}>{children}</Ctx.Provider>;
}

export const useDay = () => useContext(Ctx);
