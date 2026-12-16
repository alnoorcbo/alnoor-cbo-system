-- Membership gate: constitution agreement, approve/reject/ban decisions, blocked identities, login lockout.
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_status_check;
ALTER TABLE members DROP CONSTRAINT IF EXISTS members_constraint_1; -- name used by the in-memory test database
ALTER TABLE members ADD CONSTRAINT members_status_check
  CHECK (status IN ('pending','active','inactive','suspended','exited','rejected','banned'));

ALTER TABLE members ADD COLUMN reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE members ADD COLUMN reviewed_at TIMESTAMPTZ;
ALTER TABLE members ADD COLUMN decision_code VARCHAR(30);
ALTER TABLE members ADD COLUMN decision_note VARCHAR(255);
ALTER TABLE members ADD COLUMN registration_fee_received BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TIMESTAMPTZ;

CREATE TABLE constitution_versions (
  id            SERIAL PRIMARY KEY,
  version_label VARCHAR(40)  NOT NULL,
  title         VARCHAR(120) NOT NULL,
  file_name     VARCHAR(160) NOT NULL,
  mime_type     VARCHAR(100) NOT NULL,
  size_bytes    INTEGER      NOT NULL,
  sha256        VARCHAR(64)  NOT NULL,
  content       BYTEA        NOT NULL,
  is_current    BOOLEAN      NOT NULL DEFAULT FALSE,
  uploaded_by   INTEGER      NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE constitution_acceptances (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  version_id  INTEGER NOT NULL REFERENCES constitution_versions(id),
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip_address  VARCHAR(60),
  UNIQUE (user_id, version_id)
);

CREATE TABLE blocked_identities (
  id         SERIAL PRIMARY KEY,
  kind       VARCHAR(10)  NOT NULL CHECK (kind IN ('email','phone')),
  value      VARCHAR(255) NOT NULL,
  reason     VARCHAR(255),
  blocked_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (kind, value)
);

INSERT INTO role_permissions (role, permission) VALUES
  ('Chairperson','constitution.manage'),('Secretary','constitution.manage');
