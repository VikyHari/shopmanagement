import { useState } from "react";

/** A small puzzle to pass the time while the food is made. Nothing is sent anywhere. */
export function puzzle(holes = 40, rand: () => number = Math.random) {
  const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; };
  const lines = () => shuffle([0, 1, 2]).flatMap((band) => shuffle([0, 1, 2]).map((n) => band * 3 + n));
  const rows = lines(), cols = lines(), digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const answer = rows.flatMap((r) => cols.map((c) => digits[(r * 3 + Math.floor(r / 3) + c) % 9]!)); // a valid grid, shuffled in ways that keep it valid
  const blank = new Set(shuffle([...Array(81).keys()]).slice(0, holes));
  return { answer, given: answer.map((v, i) => (blank.has(i) ? 0 : v)) };
}

export default function Sudoku() {
  const [game, setGame] = useState(puzzle);
  const [cells, setCells] = useState(game.given);
  const [at, setAt] = useState<number | null>(null);
  const solved = cells.every((v, i) => v === game.answer[i]);
  const put = (n: number) => { if (at !== null && !game.given[at]) setCells(cells.map((v, i) => (i === at ? n : v))); };
  const again = () => { const g = puzzle(); setGame(g); setCells(g.given); setAt(null); };
  return (
    <div className="sudoku">
      <div className="sudoku-grid" role="grid" aria-label="Sudoku">
        {cells.map((v, i) => (
          <button key={i} type="button" aria-label={`Row ${Math.floor(i / 9) + 1} column ${(i % 9) + 1}: ${v || "empty"}`} aria-pressed={at === i}
            className={`${game.given[i] ? "given" : v && v !== game.answer[i] ? "wrong" : ""}${i % 9 === 2 || i % 9 === 5 ? " br" : ""}${Math.floor(i / 9) === 2 || Math.floor(i / 9) === 5 ? " bb" : ""}`}
            onClick={() => setAt(i)}>{v || ""}</button>
        ))}
      </div>
      <div className="sudoku-pad">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => <button key={n} type="button" onClick={() => put(n)}>{n}</button>)}
        <button type="button" onClick={() => put(0)}>Erase</button>
      </div>
      {solved && <p className="chip ok" role="status"><span aria-hidden="true">✓</span> Solved!</p>}
      <button type="button" onClick={again}>New puzzle</button>
    </div>
  );
}
