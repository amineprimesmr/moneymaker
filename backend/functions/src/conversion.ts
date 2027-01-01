// Conversion d'une app, personne par personne : chaque installation de la période est suivie jusqu'au paiement,
// rangée dans la version installée et dans le jour de son installation. Calculs purs, testés dans tests/conversion.test.cjs.
// Avant, un entonnoir PostHog imposait l'ordre onboarding → paywall → achat : une app dont l'onboarding se termine
// après le paiement y perdait presque tous ses acheteurs, et les essais gratuits comptaient comme des achats.

import { dayIndex, dayName } from "./days";

export const COUNTS = ["installs", "onboarding", "paywall", "start", "subscribed", "trial", "paid"] as const;
export type Counts = Record<(typeof COUNTS)[number], number>;

/** Une ligne par version et par jour d'installation (AAAA-MM-JJ, fuseau de la personne). */
export interface CohortRow extends Counts { version: string; day: string; }
export interface ScreenRow { version: string; name: string; seen: number; left: number; seconds: number }

export interface ConversionGroup {
  /** null : toutes les versions. */
  version: string | null;
  counts: Counts;
  /** Même durée juste avant ; null s'il y a trop peu d'installations pour comparer. */
  previous: Counts | null;
  daily: Counts2;
  /** Écrans d'avant le paywall, dans l'ordre : vus, et derniers écrans de ceux qui sont partis sans voir le paywall. */
  screens: { name: string; label: string; seen: number; left: number }[];
  /** Écart avec les autres versions, seulement quand le hasard ne suffit pas à l'expliquer. */
  flags: Partial<Record<"paywall" | "start" | "subscribed" | "paid", "better" | "worse">>;
}
type Counts2 = { installs: number[]; paywall: number[]; subscribed: number[]; paid: number[] };

export interface Conversion {
  days: number;
  /** Jours des tableaux `daily`, du plus ancien à aujourd'hui. */
  dayKeys: string[];
  /** Premier jour avec une installation mesurée. */
  since: string | null;
  /** L'onboarding se termine après le paywall : voir le paywall veut dire l'avoir fini. */
  onboardingEndsAfterPaywall: boolean;
  /** Étapes que l'app envoie vraiment. */
  tracked: string[];
  medianSecondsToPurchase: number | null;
  groups: ConversionGroup[];
  updatedAt: number;
}

const zero = (): Counts => ({ installs: 0, onboarding: 0, paywall: 0, start: 0, subscribed: 0, trial: 0, paid: 0 });
const add = (a: Counts, b: Counts) => { for (const k of COUNTS) a[k] += b[k]; return a; };

/** Écart significatif entre deux taux (test de proportions, 95 %) ; rien sous 100 installations ou 5 réussites attendues. */
export function compareRates(a: number, na: number, b: number, nb: number): "better" | "worse" | undefined {
  if (na < 100 || nb < 100) return undefined;
  const p = (a + b) / (na + nb);
  if (p <= 0 || p >= 1 || Math.min(na, nb) * Math.min(p, 1 - p) < 5) return undefined;
  const z = (a / na - b / nb) / Math.sqrt(p * (1 - p) * (1 / na + 1 / nb));
  return z > 1.96 ? "better" : z < -1.96 ? "worse" : undefined;
}

/** « onboarding/question/perf_pushUps » → « Question · Perf push ups ». */
export function screenLabel(raw: string): string {
  const clean = (x: string) => {
    const s = x.replace(/([a-zà-ÿ0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    return s ? s[0].toUpperCase() + s.slice(1) : "";
  };
  const parts = raw.split(/[/>:]/).map(clean).filter(p => p && p !== "Onboarding" && p !== "Page");
  return [...new Set(parts.slice(-2))].join(" · ") || raw;
}

/** 1.10 après 1.9 : du plus récent au plus ancien. */
export const byVersionDesc = (a: string, b: string) => b.localeCompare(a, "en", { numeric: true });

export function buildConversion(input: { days: number; now: number; tz?: string; rows: CohortRow[]; screens: ScreenRow[]; onboardingEndsAfterPaywall: boolean; tracked: string[]; medianSecondsToPurchase: number | null }): Conversion {
  const { days, now, tz, rows, screens } = input;
  const today = dayIndex(now, tz);
  const dayKeys = Array.from({ length: days }, (_, i) => dayName(today - days + 1 + i));
  const at = new Map(dayKeys.map((k, i) => [k, i]));
  const before = new Set(Array.from({ length: days }, (_, i) => dayName(today - 2 * days + 1 + i)));
  const versions = [...new Set(rows.filter(r => at.has(r.day)).map(r => r.version))].sort(byVersionDesc);

  const group = (version: string | null): ConversionGroup => {
    const counts = zero(), previous = zero();
    const line = () => new Array<number>(days).fill(0);
    const daily: Counts2 = { installs: line(), paywall: line(), subscribed: line(), paid: line() };
    for (const r of rows) {
      if (version !== null && r.version !== version) continue;
      const i = at.get(r.day);
      if (i === undefined) { if (before.has(r.day)) add(previous, r); continue; }
      add(counts, r);
      for (const k of ["installs", "paywall", "subscribed", "paid"] as const) daily[k][i] += r[k];
    }
    const seen = new Map<string, { name: string; label: string; seen: number; left: number; seconds: number; w: number }>();
    for (const s of screens) {
      if (version !== null && s.version !== version) continue;
      const x = seen.get(s.name) ?? { name: s.name, label: screenLabel(s.name), seen: 0, left: 0, seconds: 0, w: 0 };
      x.seconds += s.seconds * s.seen; x.w += s.seen; x.seen += s.seen; x.left += s.left;
      seen.set(s.name, x);
    }
    const order = [...seen.values()].sort((a, b) => a.seconds / Math.max(a.w, 1) - b.seconds / Math.max(b.w, 1));
    return { version, counts, previous: previous.installs >= 50 ? previous : null, daily, screens: order.map(({ name, label, seen, left }) => ({ name, label, seen, left })), flags: {} };
  };

  const all = group(null), each = versions.map(group);
  for (const g of each) for (const k of ["paywall", "start", "subscribed", "paid"] as const) {
    const f = compareRates(g.counts[k], g.counts.installs, all.counts[k] - g.counts[k], all.counts.installs - g.counts.installs);
    if (f) g.flags[k] = f;
  }
  return {
    days, dayKeys, since: rows.map(r => r.day).sort()[0] ?? null,
    onboardingEndsAfterPaywall: input.onboardingEndsAfterPaywall, tracked: input.tracked,
    medianSecondsToPurchase: input.medianSecondsToPurchase, groups: [all, ...each], updatedAt: now,
  };
}
