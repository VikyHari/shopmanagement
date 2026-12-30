import { type ReactNode, useEffect, useRef } from "react";

/** A record shown as a page that can be printed or saved as PDF (in the print window choose "Save as PDF"). Only the page is printed. */
export default function PrintSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: "start" }); }, []);
  const print = () => {
    const name = document.title;
    const done = () => { document.body.classList.remove("printing-doc"); document.title = name; window.removeEventListener("afterprint", done); };
    document.title = title; // the browser offers this as the PDF's file name
    document.body.classList.add("printing-doc");
    window.addEventListener("afterprint", done);
    window.print();
  };
  return (
    <div className="card doc" ref={ref} role="region" aria-label={title}>
      <div className="doc-actions">
        <button type="button" className="btn-p" onClick={print}>Print / Save as PDF</button>
        <button type="button" onClick={onClose}>Close</button>
      </div>
      <p className="sub">Moon :11 Cafe</p>
      <h2>{title}</h2>
      {children}
    </div>
  );
}
