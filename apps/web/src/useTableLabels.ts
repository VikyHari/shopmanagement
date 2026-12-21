import { useEffect } from "react";

/** On a phone every table row becomes a small card. The card needs each cell's column name, so copy it from the table head onto the cell. */
export function useTableLabels() {
  useEffect(() => {
    let queued = 0;
    const label = () => {
      queued = 0;
      document.querySelectorAll<HTMLTableElement>("main table").forEach((t) => {
        const heads = Array.from(t.querySelectorAll("thead th")).map((h) => h.textContent?.trim() ?? "");
        if (heads.length === 0) return;
        t.querySelectorAll("tbody tr").forEach((tr) => Array.from(tr.children).forEach((td, i) => { if (td.getAttribute("data-label") !== (heads[i] ?? "")) td.setAttribute("data-label", heads[i] ?? ""); }));
      });
    };
    const soon = () => { if (!queued) queued = window.requestAnimationFrame(label); };
    const mo = new MutationObserver(soon);
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    soon();
    return () => { mo.disconnect(); if (queued) window.cancelAnimationFrame(queued); };
  }, []);
}
