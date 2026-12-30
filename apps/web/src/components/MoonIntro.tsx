import { useEffect, useState } from "react";

const SEEN = "cipl.intro";
const still = () => typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const greeting = (hour: number) => (hour >= 5 && hour < 12 ? "Good morning" : hour >= 12 && hour < 17 ? "Good afternoon" : "Good evening");

/** The welcome after the QR scan: the sun goes down, the moon comes up, a greeting. Shown once per visit; a tap skips it. */
export default function MoonIntro() {
  const [show, setShow] = useState(() => { try { return !sessionStorage.getItem(SEEN) && !still(); } catch { return false; } });
  useEffect(() => {
    if (!show) return;
    const t = setTimeout(() => setShow(false), 4200);
    return () => { clearTimeout(t); try { sessionStorage.setItem(SEEN, "1"); } catch { /* optional */ } };
  }, [show]);
  if (!show) return null;
  return (
    <button type="button" className="intro" aria-label="Skip the welcome" onClick={() => setShow(false)}>
      <span className="intro-day" />
      <span className="intro-stars" />
      <span className="intro-sun" />
      <span className="intro-moon" />
      <span className="intro-hill" />
      <span className="intro-words">
        <b>{greeting(new Date().getHours())}!</b>
        <span>Welcome to Moon :11 Cafe</span>
      </span>
    </button>
  );
}
