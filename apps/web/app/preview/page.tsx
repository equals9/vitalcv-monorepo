import "@/styles/vitalcv.css";
import { PreviewEntry } from "@/components/vitalcv/PreviewEntry";
import {
  CandidateList,
  PreviewError,
  PreviewNotFound,
  PreviewUnavailable,
  PublicPreview,
} from "@/components/vitalcv/PublicPreview";
import { Shell } from "@/components/vitalcv/Shell";
import { parsePreviewSearchParams } from "@/lib/vitalcv/preview";
import { CLAIM_BASE_HREF, getPreviewProvider } from "@/lib/vitalcv/provider.server";

export const metadata = {
  title: "Find your public record — VitalCV",
  description:
    "A public preview with every fact attributed to its source and date. No account is created and nobody is notified.",
  // Public identifiers in the URL; still not something to index per clinician.
  robots: { index: false, follow: false },
};

// A preview is read at request time or labelled stale — never quietly cached.
export const dynamic = "force-dynamic";

type SearchParams = {
  npi?: string;
  name?: string;
  state?: string;
  specialty?: string;
};

/**
 * Next.js 15 typing (searchParams is a Promise). On Next 14, drop the
 * Promise wrapper — the `await` already works either way at runtime.
 */
export default async function PreviewPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const request = parsePreviewSearchParams(await searchParams);
  const provider = getPreviewProvider();

  if (request.kind === "entry") {
    return (
      <Shell thread={1}>
        <PreviewEntry />
      </Shell>
    );
  }
  if (request.kind === "invalid") {
    return (
      <Shell thread={1}>
        <PreviewEntry
          error={request.message}
          enteredNpi={request.enteredNpi}
          searchOpen={request.enteredNpi === undefined}
        />
      </Shell>
    );
  }

  if (request.kind === "npi") {
    const result = await provider.getByNpi(request.npi);
    return (
      <Shell thread={1}>
        {result.kind === "ok" ? (
          <PublicPreview record={result.record} claimBaseHref={CLAIM_BASE_HREF} />
        ) : result.kind === "not_found" ? (
          <PreviewNotFound npi={result.npi} sources={result.sources} />
        ) : result.kind === "unavailable" ? (
          <PreviewUnavailable reason={result.reason} sources={result.sources} />
        ) : (
          <PreviewError message={result.message} />
        )}
      </Shell>
    );
  }

  const result = await provider.searchByNameState(request.query);
  return (
    <Shell thread={1}>
      {result.kind === "ok" ? (
        <CandidateList candidates={result.candidates} sources={result.sources} />
      ) : result.kind === "unavailable" ? (
        <PreviewUnavailable reason={result.reason} sources={result.sources} />
      ) : (
        <PreviewError message={result.message} />
      )}
    </Shell>
  );
}
