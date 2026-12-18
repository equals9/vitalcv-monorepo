-- VitalCV Lane 5 database draft: CV / consent / deadlines / manual Node admin
-- Status: UNAPPLIED DRAFT. Do not run against any environment as-is.
--
-- Why this is only a draft:
--   * Lane 1 found PostgreSQL and more than one Prisma schema, including
--     apps/web/prisma/schema.prisma and the canonical backend schema at
--     apps/api/backend/prisma/schema.prisma. This lane did not have an approved,
--     usable checkout, so canonical clinician, organization, user, record,
--     consent, and notification identifiers/models are not known here.
--   * clinician_id, organization_id, operator_id, and need_id are therefore
--     TEXT placeholders with no external foreign keys. Reconcile them with the
--     canonical schema and existing consent/notification models before any
--     Prisma migration is authored.
--   * Authorization, row-level access rules, encryption, audit retention,
--     backup/deletion behavior, and review-environment behavior must be
--     designed in the live application. This file does not invent them.
--
-- Product laws represented below:
--   * Matches, Board, and public CV default off and are separate from shares.
--   * A consent pins one recipient, named fields, one CV version, and the exact
--     previewed content hash. Expiry is computed from expires_at; "expired" is
--     intentionally not a stored consent status.
--   * Share tokens are stored only as SHA-256 hashes.
--   * A reminder is "sent" only with a provider, provider message ID, and time.
--   * Connections are manual and sourced. There is no match score. Specimens
--     cannot reach submitted or later stages. Fee is derived only after a real
--     start and agreed terms; there is deliberately no clinician-fee column.

BEGIN;

CREATE TABLE clinician_visibility (
  clinician_id TEXT PRIMARY KEY,
  matches_on BOOLEAN NOT NULL DEFAULT FALSE,
  board_on BOOLEAN NOT NULL DEFAULT FALSE,
  public_cv_on BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE clinician_entered_entries (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'education', 'training', 'work', 'summary', 'publication', 'gap_explanation'
  )),
  title TEXT NOT NULL CHECK (btrim(title) <> ''),
  organization TEXT,
  detail TEXT,
  start_date DATE,
  end_date DATE,
  entered_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ,
  CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CHECK (updated_at IS NULL OR updated_at >= entered_at)
);

CREATE INDEX clinician_entered_entries_clinician_idx
  ON clinician_entered_entries (clinician_id, kind, start_date);

-- The JSONB document is the immutable, dated CvDocument returned by buildCv.
-- It retains the two source layers, clinician words, per-line issuer/source/
-- date/expiry, evidence state, and named gaps exactly as generated.
CREATE TABLE cv_versions (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  supersedes_version INTEGER CHECK (supersedes_version IS NULL OR supersedes_version > 0),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  content_hash TEXT NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  generated_at TIMESTAMPTZ NOT NULL,
  document JSONB NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  UNIQUE (clinician_id, version),
  UNIQUE (clinician_id, content_hash),
  CHECK (supersedes_version IS NULL OR supersedes_version < version)
);

CREATE INDEX cv_versions_clinician_generated_idx
  ON cv_versions (clinician_id, generated_at DESC);

-- Exact field-selected preview/share objects. Consent should pin a hash from
-- one of these documents (or a deliberately persisted full-document view),
-- never a loose description of sections.
CREATE TABLE cv_views (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  cv_version INTEGER NOT NULL,
  content_hash TEXT NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  derived_from_content_hash TEXT CHECK (
    derived_from_content_hash IS NULL OR derived_from_content_hash ~ '^[0-9a-f]{64}$'
  ),
  selection JSONB NOT NULL CHECK (
    jsonb_typeof(selection) = 'object'
    AND selection ? 'sections'
    AND jsonb_typeof(selection -> 'sections') = 'array'
    AND jsonb_array_length(selection -> 'sections') > 0
    AND selection ? 'contactFields'
    AND jsonb_typeof(selection -> 'contactFields') = 'array'
  ),
  generated_at TIMESTAMPTZ NOT NULL,
  document JSONB NOT NULL CHECK (jsonb_typeof(document) = 'object'),
  UNIQUE (clinician_id, content_hash),
  FOREIGN KEY (clinician_id, cv_version)
    REFERENCES cv_versions (clinician_id, version)
);

CREATE TABLE consent_grants (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  recipient_id TEXT NOT NULL,
  recipient_organization TEXT NOT NULL CHECK (btrim(recipient_organization) <> ''),
  recipient_named_human_or_role TEXT,
  recipient_identity_checked_how TEXT,
  purpose TEXT NOT NULL CHECK (btrim(purpose) <> ''),
  cv_version INTEGER NOT NULL,
  cv_content_hash TEXT NOT NULL CHECK (cv_content_hash ~ '^[0-9a-f]{64}$'),
  fields JSONB NOT NULL CHECK (
    jsonb_typeof(fields) = 'object'
    AND fields ? 'sections'
    AND jsonb_typeof(fields -> 'sections') = 'array'
    AND jsonb_array_length(fields -> 'sections') > 0
    AND fields ? 'contactFields'
    AND jsonb_typeof(fields -> 'contactFields') = 'array'
  ),
  -- Effective expiry is computed in the domain layer from expires_at, so a
  -- missed background job can never leave access alive.
  status TEXT NOT NULL CHECK (status IN (
    'pending_decision', 'granted', 'declined', 'revoked'
  )),
  created_at TIMESTAMPTZ NOT NULL,
  granted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  supersedes_consent_id TEXT REFERENCES consent_grants (id),
  FOREIGN KEY (clinician_id, cv_version)
    REFERENCES cv_versions (clinician_id, version),
  CHECK (expires_at > created_at),
  CHECK (status <> 'granted' OR granted_at IS NOT NULL),
  CHECK (status <> 'revoked' OR revoked_at IS NOT NULL),
  CHECK (granted_at IS NULL OR granted_at >= created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CHECK (delivered_at IS NULL OR granted_at IS NOT NULL)
);

CREATE INDEX consent_grants_clinician_status_idx
  ON consent_grants (clinician_id, status, expires_at);
CREATE INDEX consent_grants_recipient_idx
  ON consent_grants (recipient_id, expires_at);

-- Application code treats events as append-only. No database trigger is
-- proposed here because an approved clinician deletion/retention policy must
-- define the controlled exception rather than being blocked by this draft.
CREATE TABLE consent_events (
  id TEXT PRIMARY KEY,
  consent_id TEXT NOT NULL REFERENCES consent_grants (id),
  at TIMESTAMPTZ NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN (
    'requested', 'granted', 'declined', 'narrowed', 'revoked', 'expired',
    'delivered', 'viewed', 'view_denied'
  )),
  detail TEXT NOT NULL
);

CREATE INDEX consent_events_consent_at_idx
  ON consent_events (consent_id, at);

CREATE TABLE consent_views (
  id TEXT PRIMARY KEY,
  consent_id TEXT NOT NULL REFERENCES consent_grants (id),
  at TIMESTAMPTZ NOT NULL,
  viewed_by TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('share_link', 'submission', 'board'))
);

CREATE INDEX consent_views_consent_at_idx
  ON consent_views (consent_id, at DESC);

CREATE TABLE share_tokens (
  id TEXT PRIMARY KEY,
  consent_id TEXT NOT NULL REFERENCES consent_grants (id),
  -- SHA-256 of a 256-bit random token. The raw token is shown once by the
  -- server and must never be persisted or logged.
  token_hash TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  CHECK (expires_at > created_at),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CHECK (last_used_at IS NULL OR last_used_at >= created_at)
);

CREATE INDEX share_tokens_consent_idx ON share_tokens (consent_id);

-- Record-derived clocks are not duplicated here: buildDeadlines derives them
-- from volatile record lines and sourced rules supplied by the rules owner.
-- This table is only for dates explicitly entered by a clinician/operator.
CREATE TABLE explicit_deadlines (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  label TEXT NOT NULL CHECK (btrim(label) <> ''),
  owner TEXT NOT NULL CHECK (btrim(owner) <> ''),
  due_date DATE NOT NULL,
  source TEXT NOT NULL CHECK (btrim(source) <> ''),
  next_steps JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(next_steps) = 'array'),
  consequence TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ
);

CREATE INDEX explicit_deadlines_clinician_due_idx
  ON explicit_deadlines (clinician_id, due_date);

CREATE TABLE reminder_preferences (
  clinician_id TEXT PRIMARY KEY,
  email_opted_in BOOLEAN NOT NULL DEFAULT FALSE,
  -- The address itself should normally come from the canonical account, not
  -- be copied here. Add a reference only after schema reconciliation.
  offsets_days INTEGER[] NOT NULL DEFAULT ARRAY[90, 30, 7, 1, 0],
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (cardinality(offsets_days) > 0)
);

CREATE TABLE reminder_deliveries (
  reminder_key TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  deadline_id TEXT NOT NULL,
  offset_days INTEGER NOT NULL CHECK (offset_days >= 0),
  send_on DATE NOT NULL,
  due_date DATE NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'sent', 'blocked_no_provider', 'blocked_no_opt_in',
    'blocked_no_address', 'failed'
  )),
  provider TEXT,
  provider_message_id TEXT,
  error TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  last_attempt_at TIMESTAMPTZ NOT NULL,
  sent_at TIMESTAMPTZ,
  CHECK (
    (status = 'sent' AND provider IS NOT NULL AND btrim(provider) <> ''
      AND provider_message_id IS NOT NULL AND btrim(provider_message_id) <> ''
      AND sent_at IS NOT NULL)
    OR
    (status <> 'sent' AND provider_message_id IS NULL AND sent_at IS NULL)
  )
);

CREATE INDEX reminder_deliveries_clinician_due_idx
  ON reminder_deliveries (clinician_id, due_date, status);

CREATE TABLE manual_connections (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  need_id TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  organization TEXT NOT NULL CHECK (btrim(organization) <> ''),
  role TEXT NOT NULL CHECK (btrim(role) <> ''),
  need_source TEXT NOT NULL CHECK (btrim(need_source) <> ''),
  operator_id TEXT NOT NULL CHECK (btrim(operator_id) <> ''),
  rationale TEXT NOT NULL CHECK (btrim(rationale) <> ''),
  stage TEXT NOT NULL CHECK (stage IN (
    'identified', 'consent_needed', 'consented', 'submitted',
    'in_conversation', 'offer', 'started', 'closed'
  )),
  stage_since TIMESTAMPTZ NOT NULL,
  blocker TEXT,
  last_contact_at TIMESTAMPTZ,
  next_human_action TEXT,
  consent_id TEXT REFERENCES consent_grants (id),
  specimen BOOLEAN NOT NULL DEFAULT FALSE,

  -- Agreed terms are all-or-none and never defaulted or hardcoded.
  fee_percent_of_base NUMERIC(6, 3),
  guarantee_days INTEGER,
  terms_agreed_at TIMESTAMPTZ,
  terms_source TEXT,

  -- Start evidence is all-or-none. Employer fee is derived in feeOnStart only
  -- when stage = started and terms exist; clinician fee is always zero.
  start_date DATE,
  base_comp_cents BIGINT,
  start_evidence TEXT,
  start_confirmed_by TEXT,

  CHECK (
    (fee_percent_of_base IS NULL AND guarantee_days IS NULL
      AND terms_agreed_at IS NULL AND terms_source IS NULL)
    OR
    (fee_percent_of_base IS NOT NULL AND fee_percent_of_base > 0
      AND fee_percent_of_base < 100
      AND guarantee_days IS NOT NULL AND guarantee_days >= 0
      AND terms_agreed_at IS NOT NULL
      AND terms_source IS NOT NULL AND btrim(terms_source) <> '')
  ),
  CHECK (
    (start_date IS NULL AND base_comp_cents IS NULL
      AND start_evidence IS NULL AND start_confirmed_by IS NULL)
    OR
    (start_date IS NOT NULL
      AND base_comp_cents IS NOT NULL AND base_comp_cents > 0
      AND start_evidence IS NOT NULL AND btrim(start_evidence) <> ''
      AND start_confirmed_by IS NOT NULL AND btrim(start_confirmed_by) <> '')
  ),
  CHECK ((stage = 'started') = (start_date IS NOT NULL)),
  CHECK (
    NOT specimen
    OR stage IN ('identified', 'consent_needed', 'consented', 'closed')
  ),
  CHECK (stage NOT IN ('submitted', 'in_conversation', 'offer', 'started')
    OR consent_id IS NOT NULL)
);

CREATE INDEX manual_connections_stage_idx
  ON manual_connections (stage, stage_since);
CREATE INDEX manual_connections_clinician_idx
  ON manual_connections (clinician_id, stage);

CREATE TABLE connection_commitments (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES manual_connections (id),
  who TEXT NOT NULL CHECK (btrim(who) <> ''),
  promised TEXT NOT NULL CHECK (btrim(promised) <> ''),
  by_when TIMESTAMPTZ NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'kept', 'changed', 'missed')),
  evidence TEXT
);

CREATE INDEX connection_commitments_due_idx
  ON connection_commitments (state, by_when);

CREATE TABLE connection_history (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL REFERENCES manual_connections (id),
  at TIMESTAMPTZ NOT NULL,
  detail TEXT NOT NULL
);

CREATE INDEX connection_history_connection_at_idx
  ON connection_history (connection_id, at);

-- Export/delete request receipts. The report JSONB should contain the domain
-- manifest/checksum or deletion/retention/cannot-recall report. Whether this
-- receipt itself is retained after deletion is a policy decision not made here.
CREATE TABLE data_requests (
  id TEXT PRIMARY KEY,
  clinician_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('export', 'delete')),
  status TEXT NOT NULL CHECK (status IN ('requested', 'completed', 'failed')),
  requested_at TIMESTAMPTZ NOT NULL,
  completed_at TIMESTAMPTZ,
  checksum TEXT CHECK (checksum IS NULL OR checksum ~ '^[0-9a-f]{64}$'),
  report JSONB CHECK (report IS NULL OR jsonb_typeof(report) = 'object'),
  error TEXT,
  CHECK (status <> 'completed' OR completed_at IS NOT NULL),
  CHECK (completed_at IS NULL OR completed_at >= requested_at)
);

CREATE INDEX data_requests_clinician_idx
  ON data_requests (clinician_id, requested_at DESC);

COMMIT;
