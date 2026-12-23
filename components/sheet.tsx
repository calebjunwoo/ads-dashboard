import type { ReactNode } from "react";

/** One section of the sheet: a ruled line, the label in the left gutter, the content beside it. */
export function Row({ id, label, note, children }: { id: string; label: ReactNode; note?: ReactNode; children: ReactNode }) {
  return <section className="row" aria-labelledby={id}>
    <h2 className="row-label" id={id}>{label}{note && <small>{note}</small>}</h2>
    <div className="row-body">{children}</div>
  </section>;
}

/** Change against the previous period, as coloured text. `lowerIsBetter` flips the colour for costs such as CPA. */
export function Delta({ value, lowerIsBetter = false, neutral = false }: { value: number | null; lowerIsBetter?: boolean; neutral?: boolean }) {
  if (value == null) return <span className="delta flat" title="No comparable value in the previous period">new</span>;
  const pct = Math.round(value * 1000) / 10;
  if (Math.abs(pct) < 0.5) return <span className="delta flat">no change</span>;
  const good = neutral ? null : lowerIsBetter ? value < 0 : value > 0;
  return <span className={`delta ${good == null ? "flat" : good ? "up" : "down"}`}>{value > 0 ? "+" : "\u2212"}{Math.abs(pct).toFixed(1)}%</span>;
}

/** One key figure in a ruled line of figures. */
export function Figure({ label, value, children, words = false }: { label: string; value: string; children?: ReactNode; words?: boolean }) {
  return <div className="figure"><dt>{label}</dt><dd><span className={`value${words ? " words" : ""}`}>{value}</span>{children && <span className="foot">{children}</span>}</dd></div>;
}

const SEVERITY = { high: "High", medium: "Medium", low: "Low" } as const;
export function Severity({ level }: { level: keyof typeof SEVERITY }) {
  return <span className={`sev ${level}`}>{SEVERITY[level]}</span>;
}

/** Platform marker: a coloured letter, named for screen readers. */
export function Platform({ provider }: { provider: "google" | "meta" }) {
  return <span className={`chip ${provider}`} title={provider === "google" ? "Google Ads" : "Meta Ads"}>{provider === "google" ? "G" : "M"}<span className="sr">{provider === "google" ? " Google Ads" : " Meta Ads"}</span></span>;
}
