import { VITALCV_COPY } from "@/lib/vitalcv/copy";
import { Shell } from "./Shell";

export interface CoverProps {
  previewHref?: string;
  /** Today / sign-in, once auth names it. Absent = no dead returning door. */
  returningHref?: string | null;
  /** Separate audience doors, only when those routes really exist. */
  audienceLinks?: { label: string; href: string }[];
}

/**
 * The cover (Part A §2). One calm screen: definition first, mechanism,
 * one primary action, microtrust. Scrolling adds depth; comprehension
 * never depends on it. No specimen clinician, no statistics, no partner
 * implication — trust is earned by the preview itself (Cover #20), so the
 * "anatomy of a fact" below shows the shape of a line, not a person.
 */
export function Cover({
  previewHref = "/preview",
  returningHref = null,
  audienceLinks = [],
}: CoverProps) {
  const copy = VITALCV_COPY;
  return (
    <Shell>
      <h1 className="vcv-headline">{copy.headline}</h1>
      <p className="vcv-mechanism">{copy.mechanism}</p>

      <div className="vcv-actions">
        <a className="vcv-button" href={previewHref}>
          {copy.primaryAction}
        </a>
        {returningHref ? (
          <a href={returningHref}>{copy.returningAction}</a>
        ) : null}
      </div>
      <p className="vcv-microtrust">{copy.microtrust}</p>
      <p className="vcv-quiet">{copy.npiIsNotAPassword}</p>

      <section className="vcv-section" aria-labelledby="vcv-outcomes">
        <h2 id="vcv-outcomes">What it does</h2>
        <ul className="vcv-outcomes">
          {copy.outcomes.map((outcome) => (
            <li key={outcome.title}>
              <h3>{outcome.title}</h3>
              <p>{outcome.line}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="vcv-section" aria-labelledby="vcv-anatomy">
        <h2 id="vcv-anatomy">How every line reads</h2>
        <table className="vcv-anatomy">
          <tbody>
            <tr>
              <th scope="row">Fact</th>
              <td>What a public system shows — or plainly, that it was not found.</td>
            </tr>
            <tr>
              <th scope="row">Source</th>
              <td>The registry, board, or listing it came from, named.</td>
            </tr>
            <tr>
              <th scope="row">Date checked</th>
              <td>When VitalCV read that source. Not checked yet says so.</td>
            </tr>
            <tr>
              <th scope="row">Status</th>
              <td>
                Evidence complete, incomplete, or sources do not match — in
                words, never colour alone.
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="vcv-section" aria-labelledby="vcv-steps">
        <h2 id="vcv-steps">Three steps</h2>
        <ol className="vcv-steps">
          {copy.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <div className="vcv-actions">
          <a className="vcv-button" href={previewHref}>
            {copy.primaryAction}
          </a>
        </div>
      </section>

      <footer className="vcv-footer">
        <p>{copy.privacy}</p>
        <p>{copy.money}</p>
        <p>{copy.boundary}</p>
        {audienceLinks.length > 0 ? (
          <nav aria-label="Other audiences">
            {audienceLinks.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
          </nav>
        ) : null}
      </footer>
    </Shell>
  );
}
