import type { ReactNode } from "react";

export function KpiCard({ label, value, note, variant, valueClass }: {
  label: string; value: ReactNode; note?: ReactNode; variant?: "hi" | "ai"; valueClass?: string;
}) {
  return (
    <div className={`card kpi ${variant ?? ""}`}>
      <h2>{label}</h2>
      <div className={`v ${valueClass ?? ""}`} style={variant === "ai" ? { fontSize: 18 } : undefined}>{value}</div>
      {note !== undefined && <div className="delta">{note}</div>}
    </div>
  );
}
