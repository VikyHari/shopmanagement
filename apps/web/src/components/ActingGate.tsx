import { type ReactNode, useState } from "react";
import { api, useFetch } from "../api";
import { useAuth } from "../auth";
import { errText } from "./ui";

const KEY = "cipl.acting.v1";

/** The shared super admin login is asked, at every sign-in, which owner is using it. The answer is kept for the day on the server. */
export function ActingGate({ children }: { children: ReactNode }) {
  const { me, signOut } = useAuth();
  const [done, setDone] = useState(() => { try { return sessionStorage.getItem(KEY) === me?.id; } catch { return false; } });
  const [err, setErr] = useState<string | null>(null);
  const names = useFetch<{ names: string[] }>(done ? null : "/acting/choices");
  const [add, setAdd] = useState("");
  if (done) return <>{children}</>;
  const pick = async (name: string) => {
    try { await api("POST", "/acting", { name }); try { sessionStorage.setItem(KEY, me!.id); } catch { /* optional */ } setDone(true); }
    catch (e) { setErr(errText(e)); }
  };
  return (
    <main className="center" role="dialog" aria-modal="true" aria-labelledby="who-h">
      <div className="card" style={{ maxWidth: 520 }}>
        <h1 id="who-h">Who is signing in?</h1>
        <p>This is the shared super admin login. Choose your name. It is written on today's record as the owner in charge.</p>
        {err && <p role="alert" className="chip bad">{err}</p>}
        <div className="row">
          {names.data?.names.map((n) => <button key={n} type="button" className="btn-p" onClick={() => void pick(n)}>{n}</button>)}
        </div>
        {names.data && names.data.names.length === 0 && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); if (add.trim()) void api("POST", "/owner-names", { name: add.trim() }).then(() => { setAdd(""); return names.reload(); }).catch((x) => setErr(errText(x))); }}>
            <label>No owner names yet. Type one, then press Add name.<input value={add} onChange={(e) => setAdd(e.target.value)} autoComplete="off" /></label>
            <button type="submit" className="btn-p" disabled={!add.trim()}>Add name</button>
          </form>
        )}
        <p><button type="button" onClick={() => void signOut()}>Sign out</button></p>
      </div>
    </main>
  );
}
