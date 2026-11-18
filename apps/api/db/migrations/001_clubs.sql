CREATE TABLE businesses (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    time_zone text NOT NULL DEFAULT 'America/Argentina/Buenos_Aires',
    cash_enabled boolean NOT NULL DEFAULT false,
    hold_minutes integer NOT NULL DEFAULT 15 CHECK (hold_minutes BETWEEN 1 AND 60),
    whatsapp text CHECK (whatsapp ~ '^\+[1-9][0-9]{7,14}$')
);

CREATE TABLE administrators (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email text NOT NULL UNIQUE CHECK (email = lower(trim(email))),
    password_hash text NOT NULL
);

CREATE TABLE memberships (
    administrator_id uuid NOT NULL REFERENCES administrators(id) ON DELETE CASCADE,
    business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    PRIMARY KEY (administrator_id, business_id)
);

CREATE INDEX memberships_business_idx ON memberships(business_id);

CREATE TABLE admin_sessions (
    token_hash text PRIMARY KEY,
    administrator_id uuid NOT NULL REFERENCES administrators(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE INDEX admin_sessions_administrator_idx ON admin_sessions(administrator_id, expires_at);

CREATE TABLE resources (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL REFERENCES businesses(id),
    name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
    duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 15 AND 720),
    price_cents integer NOT NULL CHECK (price_cents >= 0)
);

CREATE INDEX resources_business_idx ON resources(business_id);

CREATE TABLE weekly_rules (
    resource_id uuid NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
    weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    start_minute integer NOT NULL CHECK (start_minute BETWEEN 0 AND 1439),
    end_minute integer NOT NULL CHECK (end_minute BETWEEN 1 AND 1440 AND end_minute > start_minute),
    PRIMARY KEY (resource_id, weekday, start_minute)
);
