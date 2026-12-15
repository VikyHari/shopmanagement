import { type ReactNode, createContext, useCallback, useContext, useEffect, useState } from "react";
import { ApiError, api } from "./api";
import { isNetworkError } from "./offlineQueue";

export interface Me { id: string; username: string; fullName: string; roles: string[]; permissions: string[] }
interface AuthState {
  me: Me | null;
  ready: boolean;
  can: (...perms: string[]) => boolean;
  signIn: (username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}
const KNOWN = "cipl.known-user.v1";
const forget = () => { try { localStorage.removeItem(KNOWN); sessionStorage.removeItem("cipl.acting.v1"); } catch { /* optional */ } };
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    try {
      const m = await api<Me>("GET", "/me");
      setMe(m);
      try { localStorage.setItem(KNOWN, JSON.stringify(m)); } catch { /* optional */ }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { forget(); setMe(null); }
      else if (isNetworkError(e)) {
        // the server cannot be reached: keep the person who was signed in on this device so the offline till still opens. The server still checks everything when it is reachable again.
        try { const k = localStorage.getItem(KNOWN); setMe(k ? (JSON.parse(k) as Me) : null); } catch { setMe(null); }
      } else { console.error(e); setMe(null); }
    }
    setReady(true);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const signIn = useCallback(async (username: string, password: string) => { try { sessionStorage.removeItem("cipl.acting.v1"); } catch { /* optional */ } await api("POST", "/auth/login", { username, password }); await load(); }, [load]);
  const signOut = useCallback(async () => { try { await api("POST", "/auth/logout", {}); } finally { forget(); setMe(null); } }, []);
  const can = useCallback((...perms: string[]) => perms.length === 0 || perms.some((p) => me?.permissions.includes(p)), [me]);
  return <Ctx.Provider value={{ me, ready, can, signIn, signOut }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAuth outside AuthProvider");
  return c;
}
