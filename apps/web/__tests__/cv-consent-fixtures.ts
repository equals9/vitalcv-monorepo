/** Synthetic only. No real person, license, NPI, employer, or terms. */
import type { BuildCvInput } from "@/lib/cv-consent/cv/model";

export const NOW = "2026-12-16T09:00:00Z";

export const specimenInput: BuildCvInput = {
  identity: { clinicianId: "specimen-1", displayName: "Specimen Clinician", credential: "PA-C", npi: null, specialty: "Family medicine (specimen)" },
  contact: { email: "specimen@example.invalid", phone: "000-000-0000", city: "Specimen City", state: "CA" },
  recordLines: [
    { id: "lic-1", section: "licenses", layer: "volatile_present", title: "Specimen PA license",
      evidenceStatus: "EVIDENCE_COMPLETE", issuer: "Specimen Board", source: "Specimen board lookup",
      sourceUrl: "https://example.invalid/board", collectedAt: "2026-12-10T00:00:00Z", expiryDate: "2027-01-15" },
    { id: "oig-1", section: "sanctions", layer: "volatile_present", title: "No specimen exclusion row returned",
      evidenceStatus: "EVIDENCE_COMPLETE", issuer: null, source: "Specimen exclusions file",
      collectedAt: "2026-12-10T00:00:00Z", expiryDate: null },
    { id: "cert-1", section: "certifications", layer: "volatile_present", title: "Specimen certification",
      evidenceStatus: "DRIFT_DETECTED", issuer: "Specimen Commission", source: "Specimen registry",
      collectedAt: "2026-12-10T00:00:00Z", expiryDate: "2026-11-01" },
    { id: "npi-1", section: "identifiers", layer: "immutable_past", title: "Specimen identifier row",
      evidenceStatus: "INCOMPLETE", issuer: "Specimen Registry", source: "Specimen NPPES-shaped file",
      collectedAt: "2026-12-10T00:00:00Z", expiryDate: null },
  ],
  clinicianEntries: [
    { id: "edu-1", kind: "education", title: "MPAS", organization: "Specimen University",
      startDate: "2017-08-01", endDate: "2019-05-15", enteredAt: "2026-12-01T00:00:00Z" },
    { id: "work-1", kind: "work", title: "Physician Assistant", organization: "Specimen Clinic",
      startDate: "2021-03-01", endDate: null, enteredAt: "2026-12-01T00:00:00Z",
      detail: "Primary care, in the clinician's own words." },
    { id: "gap-note", kind: "gap_explanation", title: "Family time",
      detail: "Family time, by choice.", startDate: "2019-05-15", endDate: "2021-03-01",
      enteredAt: "2026-12-01T00:00:00Z" },
  ],
};
