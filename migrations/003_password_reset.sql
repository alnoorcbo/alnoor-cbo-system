-- Session revocation counter and one-time password reset codes.
ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE password_resets (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  code_hash  VARCHAR(64) NOT NULL,
  issued_by  INTEGER REFERENCES users(id),
  expires_at TIMESTAMPTZ NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  used_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO role_permissions (role, permission) VALUES
 ('Chairperson','users.issue_reset'),('Assistant Chairperson','users.issue_reset'),('Secretary','users.issue_reset');
