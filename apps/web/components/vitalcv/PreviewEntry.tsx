import { VITALCV_COPY } from "@/lib/vitalcv/copy";
import { US_STATE_CODES } from "@/lib/vitalcv/preview";

/**
 * "Find your public record" (Part A §3). Plain GET forms — works with no
 * client JavaScript, the URL carries only public identifiers, and a
 * validation error comes back with what was typed still in the field.
 */
export function PreviewEntry({
  error,
  enteredNpi,
  searchOpen = false,
}: {
  error?: string;
  enteredNpi?: string;
  searchOpen?: boolean;
}) {
  return (
    <>
      <h1 className="vcv-title">Find your public record</h1>
      <p className="vcv-job">
        See the public professional information VitalCV can gather, where
        every fact came from, and what is missing. {VITALCV_COPY.npiIsNotAPassword}
      </p>

      {error ? (
        <div className="vcv-error" role="alert">
          <p>{error}</p>
        </div>
      ) : null}

      <form action="/preview" method="get">
        <div className="vcv-field">
          <label htmlFor="vcv-npi">NPI — 10 digits</label>
          <input
            className="vcv-input vcv-input-npi"
            id="vcv-npi"
            name="npi"
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            defaultValue={enteredNpi ?? ""}
            aria-describedby="vcv-npi-hint"
            aria-invalid={error && enteredNpi !== undefined ? true : undefined}
          />
          <span className="vcv-hint" id="vcv-npi-hint">
            Your National Provider Identifier, from the national registry
            (NPPES). It is public — entering it creates no account and
            notifies nobody.
          </span>
        </div>
        <div className="vcv-actions">
          <button className="vcv-button" type="submit">
            See my public record
          </button>
        </div>
      </form>

      <details className="vcv-fold" open={searchOpen || undefined}>
        <summary>I don&apos;t have my NPI handy — find me by name</summary>
        <p className="vcv-quiet">
          VitalCV will show the public listings that match and ask you which
          one is you. It never picks a person for you.
        </p>
        <form action="/preview" method="get">
          <div className="vcv-field">
            <label htmlFor="vcv-name">Name on your public listing</label>
            <input
              className="vcv-input"
              id="vcv-name"
              name="name"
              autoComplete="name"
              required
            />
          </div>
          <div className="vcv-field">
            <label htmlFor="vcv-state">State</label>
            <select className="vcv-select" id="vcv-state" name="state" required defaultValue="">
              <option value="" disabled>
                Choose a state
              </option>
              {US_STATE_CODES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
          <div className="vcv-field">
            <label htmlFor="vcv-specialty">Specialty (optional)</label>
            <input className="vcv-input" id="vcv-specialty" name="specialty" />
          </div>
          <div className="vcv-actions">
            <button className="vcv-button vcv-button-quiet" type="submit">
              Search public listings
            </button>
          </div>
        </form>
      </details>

      <p className="vcv-quiet" style={{ marginTop: "2.5rem" }}>
        No NPI yet — student or trainee? A public clinician record may not
        exist for you yet, and VitalCV will not pretend one does. That start
        is a separate path, not open in this preview.
      </p>
    </>
  );
}
