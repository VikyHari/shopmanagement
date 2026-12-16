/** One consistent set of line icons, drawn in the text colour, so the menu looks the same on every phone, tablet and PC (emoji do not). */
const P: Record<string, string> = {
  "/": "M3 13h8V3H3zM13 21h8V11h-8zM13 3v6h8V3zM3 21h8v-6H3z",
  "/safety-check": "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5L16 9.5",
  "/end-of-day": "M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z",
  "/pos": "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  "/orders": "M4 4h16v6H4zM6 10v10M18 10v10M6 15h12",
  "/connections": "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1",
  "/staff": "M16 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M9.5 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM21 20v-1a4 4 0 00-3-3.9M16 4.2a3.5 3.5 0 010 6.6",
  "/menu": "M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10M17 21V3c-2.5 1.5-3.5 4-3.5 7v3h3.5",
  "/inventory": "M21 8l-9-5-9 5 9 5zM3 8v8l9 5 9-5V8M12 13v8",
  "/purchasing": "M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 19.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  "/finance": "M3 7h18v12H3zM3 11h18M16 15h2",
  "/approvals": "M20 6L9 17l-5-5",
  "/reports": "M5 21V10M12 21V4M19 21v-7",
  "/analysis": "M3 17l6-6 4 4 8-9M15 6h6v6",
  "/advisor": "M12 21a9 9 0 100-18 9 9 0 000 18zM12 16a4 4 0 100-8 4 4 0 000 8zM12 12h.01",
  "/audit": "M9 3h6l1 2h3v16H5V5h3zM9 12l2 2 4-4",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 018 0v3",
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ flexShrink: 0 }}>
      <path d={P[name] ?? P["/"]} />
    </svg>
  );
}
