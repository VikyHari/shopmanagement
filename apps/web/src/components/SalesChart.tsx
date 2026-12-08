export interface HourPoint { hour: string; sales: number; previous: number }

const W = 520, H = 170, LEFT = 30, RIGHT = 510, BASE = 140, TOP = 25;

/** Bars = today (lemon), dashed line = comparison (lavender). Data values are relative units in the prototype. */
export function SalesChart({ data }: { data: HourPoint[] }) {
  const max = Math.max(...data.flatMap((d) => [d.sales, d.previous]), 1);
  const step = (RIGHT - LEFT) / data.length;
  const y = (v: number) => BASE - (v / max) * (BASE - TOP);
  const cx = (i: number) => LEFT + step * i + step / 2;
  const bar = Math.min(26, step * 0.55);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Bar chart of sales by hour with a dashed comparison line">
      <g stroke="var(--border)">
        <line x1={LEFT} y1={BASE} x2={RIGHT} y2={BASE} />
        <line x1={LEFT} y1={90} x2={RIGHT} y2={90} strokeDasharray="2 4" />
        <line x1={LEFT} y1={TOP + 15} x2={RIGHT} y2={TOP + 15} strokeDasharray="2 4" />
      </g>
      <g fill="var(--lemon)">
        {data.map((d, i) => (
          <rect key={d.hour} x={cx(i) - bar / 2} y={y(d.sales)} width={bar} height={BASE - y(d.sales)} rx={3} />
        ))}
      </g>
      <polyline fill="none" stroke="var(--lavender)" strokeWidth={2.5} strokeDasharray="6 4"
        points={data.map((d, i) => `${cx(i)},${y(d.previous)}`).join(" ")} />
      <g textAnchor="middle">
        {data.map((d, i) => <text key={d.hour} x={cx(i)} y={158}>{d.hour}</text>)}
      </g>
    </svg>
  );
}
