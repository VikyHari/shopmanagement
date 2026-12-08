export type Tone = "ok" | "warn" | "bad" | "lav";

/** Status is always icon + text + colour, never colour alone (THEME_RULES #6). */
export function StatusChip({ tone, icon, text }: { tone: Tone; icon: string; text: string }) {
  return (
    <span className={`chip ${tone}`}>
      <span aria-hidden="true">{icon}</span> {text}
    </span>
  );
}
