-- Projects: what the group is working on, planning, or has proposed. Visible to every active member; officers publish them.
CREATE TABLE projects (
  id           SERIAL PRIMARY KEY,
  title        VARCHAR(160) NOT NULL,
  description  TEXT,
  status       VARCHAR(20)  NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','upcoming','current','completed','cancelled')),
  location     VARCHAR(160),
  start_date   DATE,
  end_date     DATE,
  budget_cents BIGINT CHECK (budget_cents IS NULL OR budget_cents > 0),
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_projects_status ON projects(status);

CREATE TABLE project_updates (
  id         SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id),
  note       TEXT NOT NULL,
  posted_by  INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_project_updates_project ON project_updates(project_id);

INSERT INTO role_permissions (role, permission) VALUES
  ('Chairperson','projects.manage'),('Assistant Chairperson','projects.manage'),('Secretary','projects.manage'),
  ('Treasurer','projects.manage'),('Organizing Secretary','projects.manage');
