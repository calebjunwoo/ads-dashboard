import { loadDataset, shift } from "@/lib/dataset";
import type { DemoBusiness } from "@/lib/demo-core.mjs";
import { diagnose, sortFindings } from "@/lib/diagnosis-core.mjs";
import { customersOf, moneyIn } from "@/lib/economics";
import { completenessAt } from "@/lib/maturity-core.mjs";

/** What changed in the last complete days and what to do about it, in the workspace currency. */
export async function loadDiagnosis(options: { demo?: DemoBusiness } = {}) {
  const data = await loadDataset(options);
  if (!data) return { needsSetup: true as const };
  const { endDate, settings } = data;
  const recentSpend = data.rows.filter(r => r.date > shift(endDate, -7)).reduce((s, r) => s + r.spend, 0);
  // Without a set minimum, a campaign must carry at least 2% of the last week's spend to be judged.
  const minSpend = settings.minSpend ?? Math.max(recentSpend * 0.02, 1);
  const result = diagnose({
    rows: data.rows, store: data.store, endDate, through: data.through, noun: data.noun,
    settings: { monthlyBudget: settings.monthlyBudget }, thresholds: { minSpend },
    money: moneyIn(settings.currency), money2: moneyIn(settings.currency, 2),
  });
  const customers = customersOf(data);
  return {
    needsSetup: false as const, demo: data.demo, settings, noun: data.noun, endDate, minSpend,
    findings: sortFindings([...result.findings, ...(customers?.findings ?? [])]),
    watching: result.watching, judged: result.judged,
    arrivals: (["google", "meta"] as const).filter(p => data.rows.some(r => r.provider === p)).map(provider => ({
      provider, through: data.through[provider], learned: data.curves[provider].learned,
      byAge: [1, 2, 3, 5, 7, 14].map(age => ({ age, share: completenessAt(data.curves[provider].conversions, age) })),
    })),
    excluded: data.missingRates, staleDays: data.staleDays, hasData: data.rows.length > 0,
  };
}

export type DiagnosisData = Extract<Awaited<ReturnType<typeof loadDiagnosis>>, { needsSetup: false }>;
