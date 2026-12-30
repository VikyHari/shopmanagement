import { type FormEvent, useState } from "react";
import { Notice } from "../components/ui";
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
        <div className="brand logo"><img src="/moon11-logo.png" alt="Moon :11 Cafe: Where Taste Meets Moonlight" /></div>
        <h1>Sign in</h1>
        <label>Username<input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></label>
        {error && <Notice kind="bad" onClose={() => setError(null)}>{error}</Notice>}
        <button className="btn-p" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
    </div>
  );
}
