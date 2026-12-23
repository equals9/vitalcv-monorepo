import type { ReactNode } from "react";
import Link from "next/link";
import { VITALCV_COPY } from "@/lib/vitalcv/copy";

/**
 * Before-claim chrome (Part A, Chrome #3): wordmark, privacy in words,
 * and the one visible entry thread. After claim this is replaced wholesale
 * by Today / Record / CV / Matches — that chrome is a later slice and is
 * deliberately not stubbed here.
 */
export function EntryThread({ current }: { current: 1 | 2 | 3 }) {
  const steps = ["See", "Claim", "Get in order"] as const;
  return (
    <ol className="vcv-thread" aria-label="Where you are">
      {steps.map((step, index) => {
        const number = (index + 1) as 1 | 2 | 3;
        const done = number < current;
        return (
          <li
            key={step}
            aria-current={number === current ? "step" : undefined}
            className={done ? "vcv-thread-done" : undefined}
          >
            {done ? "✓ " : `${number} `}
            {step}
            {done ? <span className="vcv-quiet"> (done)</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

export function Shell({
  children,
  thread,
}: {
  children: ReactNode;
  thread?: 1 | 2 | 3;
}) {
  return (
    <div className="vcv">
      <a className="vcv-skip" href="#vcv-main">
        Skip to the main content
      </a>
      <div className="vcv-shell">
        <header className="vcv-chrome">
          <Link className="vcv-wordmark" href="/">
            {VITALCV_COPY.wordmark}
          </Link>
          <span className="vcv-privacy-state">Matches off — private</span>
        </header>
        {thread ? <EntryThread current={thread} /> : null}
        <main id="vcv-main">{children}</main>
      </div>
    </div>
  );
}
