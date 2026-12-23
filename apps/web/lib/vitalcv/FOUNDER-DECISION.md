# Founder decision — cover / public preview slice

Recorded for the Dec 17, 2026 sprint (Lane A staging integration).

- **EC-22 visual direction: APPROVED by Chris** (founder, Dec 17 sprint
  ruling). The cover's visual direction is settled; do not re-litigate it
  in review comments.
- **The cover stays on the review route** (`/preview-review`, noindex)
  until rendered evidence exists — desktop and mobile captures of the
  actual served surface. Green tests are not rendered evidence.
- The public preview (`/preview`) stays noindex on this slice for the
  same reason.
- NPPES wiring (this PR) changes data provenance only: the preview reads
  the public NPPES registry through the Proof Engine and attributes every
  fact to its source. It does not change the route status, the visual
  direction, or any claim the cover makes.
