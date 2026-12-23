import "@/styles/vitalcv.css";
import { Cover } from "@/components/vitalcv/Cover";
import { VITALCV_COPY } from "@/lib/vitalcv/copy";
import { RETURNING_HREF } from "@/lib/vitalcv/provider.server";

/**
 * REVIEW ROUTE ONLY — founder visual gate (EC-22).
 *
 * This mounts <Cover /> so the founder can review the design foundation
 * and cover before any homepage decision. It is NOT the live homepage:
 * `apps/web/app/page.tsx` is held under the EC-22 / founder freeze and
 * must not be replaced by this composition without a recorded
 * `FOUNDER VISUAL DECISION: GO`, rendered desktop/mobile evidence, and a
 * review URL. This route is noindex and exists only for that review.
 *
 * The public preview it links to lives at `/preview` (no pre-existing
 * `/preview` route existed in the repo, so it keeps its canonical path).
 * Its default provider returns an honest "unavailable" — no specimen or
 * invented clinician data is ever rendered.
 *
 * Signed-in bypass (Part A, Cover #19) belongs to the auth lane: a
 * recognised clinician should be redirected to Today before the cover
 * renders on the eventual homepage. It is not wired on this review route.
 */
export const metadata = {
  title: "Cover review — VitalCV",
  description: VITALCV_COPY.mechanism,
  robots: { index: false, follow: false },
};

export default function PreviewReviewPage() {
  return <Cover previewHref="/preview" returningHref={RETURNING_HREF} />;
}
