CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(30) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'Ordinary Member'
    CHECK (role IN ('Chairperson','Assistant Chairperson','Secretary','Treasurer','Organizing Secretary','Ordinary Member')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE members (
  id SERIAL PRIMARY KEY,
  user_id INTEGER UNIQUE REFERENCES users(id),
  an_number VARCHAR(20) UNIQUE,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  other_names VARCHAR(120),
  phone_number VARCHAR(30) NOT NULL,
  date_of_birth DATE,
  gender VARCHAR(20),
  physical_address VARCHAR(255),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','active','inactive','suspended','exited')),
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE membership_status_history (
  id SERIAL PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id),
  old_status VARCHAR(20),
  new_status VARCHAR(20) NOT NULL,
  changed_by INTEGER REFERENCES users(id),
  reason VARCHAR(255),
  changed_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE contributions (
  id SERIAL PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id),
  amount_cents BIGINT NOT NULL CHECK (amount_cents <> 0),
  category VARCHAR(40) NOT NULL DEFAULT 'daily',
  contribution_date DATE NOT NULL,
  payment_reference VARCHAR(60) UNIQUE,
  entry_type VARCHAR(10) NOT NULL DEFAULT 'payment' CHECK (entry_type IN ('payment','reversal')),
  reverses_id INTEGER REFERENCES contributions(id),
  notes VARCHAR(255),
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id SERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users(id),
  action VARCHAR(60) NOT NULL,
  target_type VARCHAR(40),
  target_id INTEGER,
  details TEXT,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);
