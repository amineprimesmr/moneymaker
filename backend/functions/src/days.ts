// Jours civils dans le fuseau de la personne. Sans fuseau : jours UTC, comme avant (anciennes versions de l'app, MCP).
// Pur, sans Firestore : testé dans tests/days.test.cjs.

const DAY = 86400000, HOUR = 3600000, SLOT = 15 * 60000;
const formats = new Map<string, Intl.DateTimeFormat>();
const offsets = new Map<string, number>();

/** Fuseau demandé (?tz=Europe/Paris) ; undefined s'il est absent ou inconnu. */
export function parseTz(v: unknown): string | undefined {
  if (typeof v !== "string" || !v || v.length > 64) return undefined;
  try { format(v); return v; } catch { return undefined; }
}

function format(tz: string) {
  let f = formats.get(tz);
  if (!f) formats.set(tz, f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  return f;
}

/** Décalage entre l'heure murale et UTC. Gardé par quart d'heure : Intl est lent et un graphique date des milliers de ventes. */
function offsetAt(t: number, tz: string): number {
  const slot = Math.floor(t / SLOT) * SLOT, k = `${tz}|${slot}`;
  const hit = offsets.get(k);
  if (hit !== undefined) return hit;
  const p: Record<string, number> = {};
  for (const x of format(tz).formatToParts(new Date(slot))) if (x.type !== "literal") p[x.type] = Number(x.value);
  const off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - slot;
  if (offsets.size > 50000) offsets.clear();
  offsets.set(k, off);
  return off;
}

/** Jour civil (entier, jours depuis 1970) d'un instant. */
export const dayIndex = (t: number, tz?: string) => Math.floor((tz ? t + offsetAt(t, tz) : t) / DAY);
/** AAAA-MM-JJ d'un jour civil. */
export const dayName = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** AAAA-MM-JJ d'un instant dans le fuseau. */
export const localDate = (t: number, tz?: string) => dayName(dayIndex(t, tz));

/** Instant où commence un jour civil. */
export function dayStart(day: number, tz?: string): number {
  const wall = day * DAY;
  if (!tz) return wall;
  const t = wall - offsetAt(wall - offsetAt(wall, tz), tz);
  // Pays où l'heure change à minuit pile : 0 h n'existe pas ce jour-là, il commence à 1 h.
  return dayIndex(t, tz) < day ? t + HOUR : t;
}

/** Heure murale ramenée sur l'axe UTC (pour trouver le début de la semaine ou du mois). */
export const wallTime = (t: number, tz?: string) => tz ? t + offsetAt(t, tz) : t;

/** Apple ne publie que des jours UTC. Chaque jour UTC est réparti sur les jours du fuseau selon l'heure réelle des
 *  installations vues par le SDK (`hours` : installations par heure UTC). Aucun téléchargement n'est perdu ni inventé. */
export function splitByLocalDay(byDay: Record<string, number>, hours: Record<string, Record<string, number>>, tz?: string): Record<string, number> {
  if (!tz) return byDay;
  const out: Record<string, number> = {};
  for (const [date, n] of Object.entries(byDay)) {
    const t0 = Date.parse(`${date}T00:00:00Z`);
    const weights = new Map<string, number>();
    let sum = 0;
    for (const [h, w] of Object.entries(hours[date] ?? {})) {
      if (!(w > 0)) continue;
      const d = localDate(t0 + Number(h) * HOUR, tz);
      weights.set(d, (weights.get(d) ?? 0) + w); sum += w;
    }
    if (!sum) { out[date] = (out[date] ?? 0) + n; continue; }
    // Plus grands restes : des nombres entiers dont la somme est exactement celle du jour Apple.
    const parts = [...weights].map(([d, w]) => { const x = n * w / sum; return { d, n: Math.floor(x), rest: x - Math.floor(x) }; });
    let left = n - parts.reduce((a, p) => a + p.n, 0);
    for (const p of [...parts].sort((a, b) => b.rest - a.rest)) { if (left <= 0) break; p.n++; left--; }
    for (const p of parts) if (p.n) out[p.d] = (out[p.d] ?? 0) + p.n;
  }
  return out;
}
