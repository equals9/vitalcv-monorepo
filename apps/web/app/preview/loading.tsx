import "@/styles/vitalcv.css";
import { PreviewLoading } from "@/components/vitalcv/PublicPreview";
import { Shell } from "@/components/vitalcv/Shell";

/** Honest assembly: no invented progress, no source list before it exists. */
export default function Loading() {
  return (
    <Shell thread={1}>
      <PreviewLoading />
    </Shell>
  );
}
