import { useRef, useState } from "react";
import { dishPhoto, isDrink } from "../dishPhotos";

interface Spot { left: number; bottom: number; width: number; height: number; z: number }

/** Where each thing stands: food heaped in up to three rows, glasses at the back right. */
function layout(food: number, drinks: number): { food: Spot[]; drinks: Spot[] } {
  const perRow = food <= 1 ? 1 : food === 2 || food === 4 ? 2 : food <= 9 ? 3 : 4;
  const rows = Math.ceil(food / perRow);
  const width = food <= 1 ? 58 : food <= 2 ? 47 : food <= 4 ? 40 : food <= 9 ? 34 : 28;
  const height = food <= 2 ? 140 : food <= 4 ? 100 : food <= 9 ? 84 : 72;
  const bottoms = rows <= 1 ? [38] : rows === 2 ? [80, 24] : [104, 64, 22];
  const room = drinks && food ? 76 : 92; // leave the right side for the glasses
  return {
    food: Array.from({ length: food }, (_, i) => {
      const r = Math.floor(i / perRow), inRow = Math.min(perRow, food - r * perRow), step = Math.min(width * 0.84, room / inRow);
      return { left: room / 2 + (drinks && food ? 6 : 4) + (i % perRow - (inRow - 1) / 2) * step, bottom: bottoms[r]!, width, height, z: 10 + r * 4 };
    }),
    drinks: Array.from({ length: drinks }, (_, i) => food
      ? { left: 87 - i * 12, bottom: 70 + (i % 2) * 8, width: 20, height: 112, z: 12 - i }
      : { left: 50 + (i - (drinks - 1) / 2) * 18, bottom: 46, width: 26, height: 140, z: 12 + i }),
  };
}

/** A tilted steel tray showing what is in the order, one picture for each portion. Drag it sideways to turn it. */
export default function DishTray({ names }: { names: string[] }) {
  const [turn, setTurn] = useState(0);
  const from = useRef<{ x: number; turn: number } | null>(null);
  const seen: Record<string, number> = {};
  const all = names.map((n) => ({ n, key: `${n}-${(seen[n] = (seen[n] ?? 0) + 1)}` }));
  const food = all.filter((x) => !isDrink(x.n)).slice(0, 12), drinks = all.filter((x) => isDrink(x.n)).slice(0, 5);
  const spots = layout(food.length, drinks.length);
  const hidden = names.length - food.length - drinks.length;
  const stop = () => { from.current = null; };
  const stand = (x: { n: string; key: string }, s: Spot) => {
    const src = dishPhoto(x.n);
    return (
      <figure key={x.key} className="tray-food" style={{ left: `${s.left}%`, bottom: s.bottom, width: `${s.width}%`, height: s.height, zIndex: s.z }}>
        {src ? <img src={src} alt="" draggable={false} /> : <span>{x.n}</span>}
      </figure>
    );
  };
  return (
    <div
      className="tray-stage"
      role="img"
      aria-label={names.length ? `Your tray: ${names.join(", ")}` : "Your tray is empty"}
      onPointerDown={(e) => { from.current = { x: e.clientX, turn }; }}
      onPointerMove={(e) => { const f = from.current; if (f) setTurn(Math.max(-22, Math.min(22, f.turn + (e.clientX - f.x) / 5))); }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
    >
      <div className="tray-turn" style={{ transform: `rotateY(${turn}deg)` }}>
        <div className="tray-metal" />
        {names.length === 0 && <span className="tray-empty">Tap a dish and watch your tray fill up</span>}
        {food.map((x, i) => stand(x, spots.food[i]!))}
        {drinks.map((x, i) => stand(x, spots.drinks[i]!))}
        {hidden > 0 && <span className="tray-more">+{hidden} more</span>}
      </div>
    </div>
  );
}
