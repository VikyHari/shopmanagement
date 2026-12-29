import { useCallback, useEffect, useState } from "react";

export type Theme = "dark" | "light";
const KEY = "bite-theme"; // new key so older saved "dark" choices from before the Moon :11 Cafe look do not carry over

function initial(): Theme {
  const stored = localStorage.getItem(KEY);
  if (stored === "dark" || stored === "light") return stored;
  // The warm cream look is the Moon :11 Cafe brand, so light is the default. A person can still switch to dark and it is remembered.
  return "light";
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(KEY, theme);
  }, [theme]);
  const toggle = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), []);
  return { theme, toggle };
}
