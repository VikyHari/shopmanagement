import { type ReactNode } from "react";
import { Modal } from "./ui";

/** A record shown in a popup that can be printed or saved as PDF (in the print window choose "Save as PDF"). Only the record is printed. */
export default function PrintSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const print = () => {
    const name = document.title;
    const done = () => { document.body.classList.remove("printing-doc"); document.title = name; window.removeEventListener("afterprint", done); };
    document.title = title; // the browser offers this as the PDF's file name
    document.body.classList.add("printing-doc");
    window.addEventListener("afterprint", done);
    window.print();
  };
  return (
    <Modal size="wide" title={title} onClose={onClose} footer={<><button type="button" className="btn-p" onClick={print}>Print / Save as PDF</button><button type="button" onClick={onClose}>Close</button></>}>
      <div className="doc">
        <div className="doc-head"><p className="sub">Moon :11 Cafe</p><h2>{title}</h2></div>
        {children}
      </div>
    </Modal>
  );
}
