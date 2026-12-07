DROP TABLE IF EXISTS borrow_records, equipment, users;

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         VARCHAR(255) NOT NULL UNIQUE CHECK (email <> ''),
  password_hash TEXT NOT NULL,
  name          VARCHAR(100) NOT NULL,
  role          VARCHAR(10) NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE equipment (
  id            SERIAL PRIMARY KEY,
  name          VARCHAR(100) NOT NULL CHECK (name <> ''),
  category      VARCHAR(50),
  total_qty     INTEGER NOT NULL,
  available_qty INTEGER NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (0 <= available_qty AND available_qty <= total_qty)
);

CREATE TABLE borrow_records (
  id           SERIAL PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  equipment_id INTEGER NOT NULL REFERENCES equipment(id),
  borrowed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  due_date     DATE NOT NULL,
  returned_at  TIMESTAMPTZ,
  status       VARCHAR(10) NOT NULL DEFAULT 'borrowed' CHECK (status IN ('borrowed', 'returned'))
);
