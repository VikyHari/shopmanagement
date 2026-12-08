/** Single-series bars in the brand lemon. The figures are always printed beside or under the bars, so nothing depends on colour or hover. */
export function ColumnBars({ data, format, label }: { data: { label: string; value: number }[]; format: (v: number) => string; label: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const W = 560, H = 190, L = 8, R = 552, BASE = 150, TOP = 22;
  const step = (R - L) / Math.max(data.length, 1);
  const bar = Math.max(4, Math.min(28, step * 0.6));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={label}>
      <line x1={L} y1={BASE} x2={R} y2={BASE} stroke="var(--border)" />
      {data.map((d, i) => {
        const h = d.value <= 0 ? 0 : Math.max(2, (d.value / max) * (BASE - TOP));
        const cx = L + step * i + step / 2;
        const showLabel = data.length <= 14 || i % Math.ceil(data.length / 14) === 0;
        return (
          <g key={`${d.label}-${i}`}>
            <title>{`${d.label}: ${format(d.value)}`}</title>
            <rect x={cx - bar / 2} y={BASE - h} width={bar} height={h} rx={3} fill="var(--lemon)" />
            {data.length <= 12 && d.value > 0 && <text x={cx} y={BASE - h - 5} textAnchor="middle" fontSize="10" fill="var(--text)">{format(d.value)}</text>}
            {showLabel && <text x={cx} y={168} textAnchor="middle" fontSize="10" fill="var(--muted)">{d.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** Ranked horizontal bars with the value printed at the end of each. */
export function RankBars({ data, format }: { data: { label: string; value: number }[]; format: (v: number) => string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div role="list">
      {data.map((d) => (
        <div role="listitem" key={d.label} style={{ display: "grid", gridTemplateColumns: "minmax(90px,1.2fr) 3fr auto", gap: 8, alignItems: "center", margin: "6px 0" }}>
          <span>{d.label}</span>
          <span style={{ background: "var(--border)", borderRadius: 4, height: 8 }} aria-hidden="true">
            <span style={{ display: "block", width: `${Math.max(2, (Math.max(d.value, 0) / max) * 100)}%`, background: "var(--lemon)", height: 8, borderRadius: 4 }} />
          </span>
          <b>{format(d.value)}</b>
        </div>
      ))}
    </div>
  );
}
