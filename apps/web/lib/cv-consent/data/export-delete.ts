/**
 * Export and delete, beside the consent controls in plain words.
 *
 * The repository is an interface the live app implements against its real
 * store; this module owns the order of operations and the honesty:
 * - Export is a manifest + checksum over everything the repository returns,
 *   so "everything we hold" is checkable, section by section.
 * - Delete revokes shares FIRST, then deletes, then reports exactly what
 *   was deleted and anything retained — with the repository's stated
 *   reason. This module invents no retention law and hides no retention.
 * - Copies already delivered to a recipient cannot be recalled; the report
 *   carries that forward instead of promising a clean universe.
 */
import { contentHashOf } from "../shared/canonical";

export interface ClinicianDataRepository {
  /** Every section held for this clinician: record, CV versions, consents, views, deadlines, entries... */
  collect(clinicianId: string): Promise<Record<string, unknown>>;
  /** Emergency-stop equivalent in the store. Returns what stopped / cannot be recalled. */
  revokeAllShares(clinicianId: string, now: string): Promise<{ stopped: string[]; cannotRecall: string[] }>;
  deleteClinicianData(clinicianId: string): Promise<{
    deleted: { section: string; records: number }[];
    retained: { section: string; records: number; reason: string }[];
  }>;
}

export interface DataExport {
  schemaVersion: 1;
  clinicianId: string;
  exportedAt: string;
  manifest: { section: string; records: number | null }[];
  checksum: string;
  data: Record<string, unknown>;
  statement: string;
}

export async function buildDataExport(
  repo: ClinicianDataRepository, clinicianId: string, now: string,
): Promise<DataExport> {
  const data = await repo.collect(clinicianId);
  return {
    schemaVersion: 1, clinicianId, exportedAt: now,
    manifest: Object.entries(data).sort(([a], [b]) => a.localeCompare(b))
      .map(([section, v]) => ({ section, records: Array.isArray(v) ? v.length : null })),
    checksum: contentHashOf(data), data,
    statement:
      "Everything VitalCV holds for you, as collected and entered, with sources and dates. " +
      "Provenance, not verification. Copies you consented to send also exist with those recipients; " +
      "your consent ledger in this export names them.",
  };
}

export interface DeletionReport {
  clinicianId: string;
  requestedAt: string;
  completedAt: string;
  sharesStopped: string[];
  cannotRecall: string[];
  deleted: { section: string; records: number }[];
  retained: { section: string; records: number; reason: string }[];
  plainWords: string;
}

export async function executeDeletion(
  repo: ClinicianDataRepository, clinicianId: string,
  opts: { now: string; explicitConfirmation: boolean; completedAt?: string },
): Promise<DeletionReport> {
  if (!opts.explicitConfirmation)
    throw new Error("Delete needs explicit confirmation in complete words. Nothing was deleted.");
  // Shares stop first, always. If this throws, deletion does not proceed
  // and no half-deleted, still-shared state can exist.
  const { stopped, cannotRecall } = await repo.revokeAllShares(clinicianId, opts.now);
  const { deleted, retained } = await repo.deleteClinicianData(clinicianId);
  const n = deleted.reduce((s, d) => s + d.records, 0);
  return {
    clinicianId, requestedAt: opts.now, completedAt: opts.completedAt ?? opts.now,
    sharesStopped: stopped, cannotRecall, deleted, retained,
    plainWords: [
      `Deleted ${n} records across ${deleted.length} sections. Matches, Board, and public CV are off; ${stopped.length} share${stopped.length === 1 ? "" : "s"} stopped.`,
      retained.length
        ? `Retained: ${retained.map((r) => `${r.section} (${r.records}) — ${r.reason}`).join("; ")}.`
        : "Nothing retained.",
      cannotRecall.length ? `Cannot be recalled: ${cannotRecall.join(" ")}` : "Nothing had been delivered to anyone.",
    ].join(" "),
  };
}
