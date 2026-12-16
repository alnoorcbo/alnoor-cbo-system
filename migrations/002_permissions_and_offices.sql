-- Configurable permissions (no permission is tied to a person) and controlled office transfers.
CREATE TABLE role_permissions (
  role       VARCHAR(40) NOT NULL,
  permission VARCHAR(60) NOT NULL,
  PRIMARY KEY (role, permission)
);

INSERT INTO role_permissions (role, permission) VALUES
 ('Chairperson','members.view_all'),('Assistant Chairperson','members.view_all'),('Secretary','members.view_all'),('Treasurer','members.view_all'),('Organizing Secretary','members.view_all'),
 ('Chairperson','members.change_status'),('Assistant Chairperson','members.change_status'),('Secretary','members.change_status'),
 ('Chairperson','members.view_history'),('Assistant Chairperson','members.view_history'),('Secretary','members.view_history'),
 ('Chairperson','contributions.record'),('Treasurer','contributions.record'),
 ('Chairperson','contributions.reverse'),('Treasurer','contributions.reverse'),
 ('Chairperson','contributions.view_ledger'),('Treasurer','contributions.view_ledger'),
 ('Chairperson','contributions.view_summary'),('Treasurer','contributions.view_summary'),
 ('Chairperson','offices.view'),('Assistant Chairperson','offices.view'),('Secretary','offices.view'),('Treasurer','offices.view'),('Organizing Secretary','offices.view'),
 ('Chairperson','offices.propose'),('Assistant Chairperson','offices.propose'),('Secretary','offices.propose'),('Treasurer','offices.propose'),('Organizing Secretary','offices.propose'),
 ('Chairperson','offices.approve'),('Assistant Chairperson','offices.approve'),('Secretary','offices.approve'),('Treasurer','offices.approve'),('Organizing Secretary','offices.approve'),
 ('Chairperson','permissions.manage'),
 ('Chairperson','audit.view'),('Assistant Chairperson','audit.view');

CREATE TABLE office_transfers (
  id                 SERIAL PRIMARY KEY,
  office             VARCHAR(40) NOT NULL,
  target_user_id     INTEGER NOT NULL REFERENCES users(id),
  outgoing_user_id   INTEGER REFERENCES users(id),
  proposed_by        INTEGER NOT NULL REFERENCES users(id),
  reason             VARCHAR(255) NOT NULL,
  required_approvals INTEGER NOT NULL CHECK (required_approvals >= 0),
  status             VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','executed','rejected','cancelled')),
  created_at         TIMESTAMP NOT NULL DEFAULT now(),
  resolved_at        TIMESTAMP
);

CREATE TABLE office_transfer_approvals (
  id               SERIAL PRIMARY KEY,
  transfer_id      INTEGER NOT NULL REFERENCES office_transfers(id),
  approver_user_id INTEGER NOT NULL REFERENCES users(id),
  decision         VARCHAR(10) NOT NULL CHECK (decision IN ('approve','reject')),
  created_at       TIMESTAMP NOT NULL DEFAULT now(),
  UNIQUE (transfer_id, approver_user_id)
);
