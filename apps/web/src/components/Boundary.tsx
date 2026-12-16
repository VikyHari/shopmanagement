import { Component, type ReactNode } from "react";

/** If one screen fails, the rest of the app keeps working and the person sees a plain message instead of a blank page. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err: unknown) { console.error("Screen error", err); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card" role="alert">
        <h1>Something went wrong on this screen</h1>
        <p className="sub">Nothing you entered has been lost from the records. Please reload the screen. If it keeps happening, tell the person who looks after the system.</p>
        <button type="button" className="btn-p" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
