/** Calendar-date math on YYYY-MM-DD only. Instants stay ISO strings elsewhere;
 *  deadlines are dates, so no timezone can silently move a due date. */
export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function datePart(iso: string): string {
  const d = iso.slice(0, 10);
  if (!isIsoDate(d)) throw new Error(`Not an ISO date or instant: ${iso}`);
  return d;
}

export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${datePart(from)}T00:00:00Z`);
  const b = Date.parse(`${datePart(to)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function addDays(date: string, days: number): string {
  const d = new Date(Date.parse(`${datePart(date)}T00:00:00Z`) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}
