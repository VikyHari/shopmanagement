import type { ReactNode } from "react";

/** A table that scrolls sideways inside its card on a small screen, with an empty state. */
export function Tbl({ head, rows, num = [], empty = "Nothing in this period." }: { head: string[]; rows: ReactNode[][]; num?: number[]; empty?: string }) {
  if (rows.length === 0) return <p className="sub">{empty}</p>;
  return (
    <div className="scroll"><table>
      <thead><tr>{head.map((h, i) => <th key={h} className={num.includes(i) ? "n" : undefined}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={num.includes(j) ? "n" : undefined}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}
export const Card = ({ title, children }: { title: string; children: ReactNode }) => <div className="card sec"><h2>{title}</h2>{children}</div>;
