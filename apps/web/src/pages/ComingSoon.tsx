import { SECTIONS } from "../sections";

/** Honest placeholder: says plainly that the screen is not built, and what the backend already does. */
export default function ComingSoon({ path }: { path: string }) {
  const s = SECTIONS.find((x) => x.path === path);
  if (!s) return null;
  return (
    <>
      <header className="top">
        <div>
          <h1>{s.label}</h1>
          <div className="sub">Screen not built yet</div>
        </div>
      </header>
      <div className="card">
        <h2>Status</h2>
        <p><span className="chip warn"><span aria-hidden="true">⏳</span> Not built yet</span> &nbsp;This screen is planned.</p>
        <p>{s.description}</p>
        <p className="sub">{s.backend}</p>
      </div>
    </>
  );
}
