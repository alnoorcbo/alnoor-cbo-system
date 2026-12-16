-- Income other than regular member contributions: donations, grants, fines and penalties, and income from group projects and assets.
-- Like contributions, entries are never edited or deleted. A mistake is corrected by a reversal entry.
CREATE TABLE income_entries (
  id            SERIAL PRIMARY KEY,
  source_type   VARCHAR(20) NOT NULL CHECK (source_type IN ('donation','grant','fine','project_income','asset_income','other')),
  amount_cents  BIGINT NOT NULL CHECK (amount_cents <> 0),
  income_date   DATE NOT NULL,
  entry_type    VARCHAR(10) NOT NULL DEFAULT 'receipt' CHECK (entry_type IN ('receipt','reversal')),
  reverses_id   INTEGER REFERENCES income_entries(id),
  member_id     INTEGER REFERENCES members(id),
  purpose       VARCHAR(30) CHECK (purpose IS NULL OR purpose IN ('education','community_uplift','charity','health','emergency_relief','general','other')),
  source_name   VARCHAR(160),
  project_id    INTEGER REFERENCES projects(id),
  reference     VARCHAR(60) UNIQUE,
  notes         VARCHAR(255),
  recorded_by   INTEGER NOT NULL REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_income_member ON income_entries(member_id);
CREATE INDEX idx_income_type ON income_entries(source_type);

INSERT INTO role_permissions (role, permission) VALUES
  ('Chairperson','income.record'),('Treasurer','income.record'),
  ('Chairperson','income.reverse'),('Treasurer','income.reverse'),
  ('Chairperson','income.view'),('Assistant Chairperson','income.view'),('Secretary','income.view'),('Treasurer','income.view');
