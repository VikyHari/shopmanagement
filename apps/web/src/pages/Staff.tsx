import { useState } from "react";
import { api, useFetch } from "../api";
import { Field, Loading, Notice, PageHeader, errText } from "../components/ui";

interface User { id: string; username: string; fullName: string; active: boolean; roles: string[]; createdAt: string }
const ROLES: [string, string][] = [
  ["cashier", "Cashier: runs the day (opening checks, POS, Orders, end of day)"],
  ["super_admin", "Super admin: shared login with every owner right. It asks which owner is using it, every time"],
  ["inventory_manager", "Stock manager: stock and counts"],
  ["purchase_manager", "Purchase manager: buying and goods received"],
  ["accountant", "Accountant: finance and verifying the cash"],
];
const MIN = 10;

/** Owners create and switch off the logins. The password is typed here, by the owner, and only its hash is stored. */
export default function Staff() {
  const users = useFetch<User[]>("/users");
  const names = useFetch<{ id: string; name: string; active: boolean }[]>("/owner-names");
  const [newName, setNewName] = useState("");
  const [f, setF] = useState({ username: "", fullName: "", role: "cashier", pw: "", pw2: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "bad"; text: string } | null>(null);
  const [off, setOff] = useState<{ id: string; reason: string } | null>(null);
  const problem = f.username.trim() && !/^[a-z0-9._-]{3,32}$/i.test(f.username.trim()) ? "Username: 3 to 32 letters, digits, . _ -"
    : f.pw && f.pw.length < MIN ? `Password: at least ${MIN} characters` : f.pw2 && f.pw !== f.pw2 ? "The two passwords do not match" : null;
  const ready = f.username.trim() && f.fullName.trim() && f.pw.length >= MIN && f.pw === f.pw2 && !problem;
  const act = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); setMsg({ kind: "ok", text: ok }); await users.reload(); } catch (e) { setMsg({ kind: "bad", text: errText(e) }); } };

  return (
    <>
      <PageHeader title="Staff logins" sub="One personal login for each person. Never share a login." />
      {msg && <Notice onClose={() => setMsg(null)} kind={msg.kind}>{msg.text}</Notice>}
      <div className="card">
        <h2>Add a login</h2>
        <form onSubmit={(e) => { e.preventDefault(); if (!ready) return; void act(async () => {
          await api("POST", "/users", { username: f.username.trim(), fullName: f.fullName.trim(), password: f.pw, roles: [f.role] });
          setF({ username: "", fullName: "", role: f.role, pw: "", pw2: "" });
        }, `Login ${f.username.trim()} created. Give the person their username and the password you typed.`); }}>
          <div className="row">
            <Field label="Full name"><input value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} autoComplete="off" /></Field>
            <Field label="Username (they type this to sign in)"><input value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} autoComplete="off" /></Field>
            <Field label="Role"><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          </div>
          <div className="row">
            <Field label={`Password (at least ${MIN} characters)`}><input type="password" value={f.pw} onChange={(e) => setF({ ...f, pw: e.target.value })} autoComplete="new-password" /></Field>
            <Field label="Type it again"><input type="password" value={f.pw2} onChange={(e) => setF({ ...f, pw2: e.target.value })} autoComplete="new-password" /></Field>
            <button type="submit" className="btn-p" disabled={!ready}>Create login</button>
          </div>
          {problem && <p className="sub bad">{problem}</p>}
        </form>
        <p className="sub">Owners are not created here. A person who leaves is switched off below, never deleted, so their past records stay.</p>
      </div>
      <div className="card">
        <h2>Owner names (for the super admin sign-in)</h2>
        <p className="sub">These are names only, not logins. The super admin login asks "Who is signing in?" and the chosen name is written on the day's record.</p>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) void act(async () => { await api("POST", "/owner-names", { name: newName.trim() }); setNewName(""); await names.reload(); }, `${newName.trim()} added to the list`); }}>
          <Field label="Owner's name"><input value={newName} onChange={(e) => setNewName(e.target.value)} autoComplete="off" /></Field>
          <button type="submit" className="btn-p" disabled={!newName.trim()}>Add name</button>
        </form>
        <ul>
          {names.data?.map((n) => <li key={n.id}>{n.name} {n.active ? <button type="button" onClick={() => void act(async () => { await api("POST", `/owner-names/${n.id}/off`, {}); await names.reload(); }, `${n.name} removed from the list`)}>Remove</button> : <span className="sub">(removed)</span>}</li>)}
        </ul>
      </div>
      <div className="card">
        <h2>Logins</h2>
        <Loading error={users.error} loading={users.loading} />
        <table>
          <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th /></tr></thead>
          <tbody>
            {users.data?.map((u) => (
              <tr key={u.id}>
                <td>{u.fullName}</td><td>{u.username}</td><td>{u.roles.join(", ").replaceAll("_", " ")}</td>
                <td>{u.active ? <span className="chip ok"><span aria-hidden="true">✓</span> Active</span> : <span className="chip warn"><span aria-hidden="true">⏳</span> Switched off</span>}</td>
                <td>
                  {u.active && !u.roles.includes("owner") && (off?.id === u.id
                    ? <div className="row"><input aria-label={`Reason for switching off ${u.username}`} placeholder="Reason" value={off.reason} onChange={(e) => setOff({ id: u.id, reason: e.target.value })} />
                        <button type="button" disabled={off.reason.trim().length < 3} onClick={() => void act(async () => { await api("POST", `/users/${u.id}/deactivate`, { reason: off.reason.trim() }); setOff(null); }, `${u.username} switched off`)}>Confirm</button>
                        <button type="button" onClick={() => setOff(null)}>Cancel</button></div>
                    : <button type="button" onClick={() => setOff({ id: u.id, reason: "" })}>Switch off</button>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
