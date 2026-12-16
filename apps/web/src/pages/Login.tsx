import { type FormEvent, useState } from "react";
import { useAuth } from "../auth";

export default function Login() {
  const { signIn } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await signIn(username, password); } catch (err) { setError(err instanceof Error ? err.message : "Sign-in failed"); } finally { setBusy(false); }
  }
  return (
    <div className="center">
      <form className="card login" onSubmit={submit} aria-label="Sign in">
        <div className="brand logo"><img className="on-light" src="/logo-espresso.png" alt="BITE ARENA: play, eat, repeat" /><img className="on-dark" src="/logo-cream.png" alt="" aria-hidden="true" /></div>
        <h1>Sign in</h1>
        <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        {error && <p className="chip bad" role="alert"><span aria-hidden="true">⚠</span> {error}</p>}
        <button className="btn-p" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}
