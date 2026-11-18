CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE occupancies (
    id uuid PRIMARY KEY,
    resource_id uuid NOT NULL REFERENCES resources (id),
    kind text NOT NULL CHECK (kind IN ('booking', 'block', 'fixed')),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    active boolean NOT NULL DEFAULT true,
    expires_at timestamptz,
    CHECK (starts_at < ends_at),
    CONSTRAINT occupancies_no_overlap EXCLUDE USING gist (
        resource_id WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
    ) WHERE (active)
);

CREATE INDEX occupancies_resource_start ON occupancies (resource_id, starts_at);
CREATE INDEX occupancies_due_to_expire ON occupancies (expires_at) WHERE active AND expires_at IS NOT NULL;

CREATE TABLE bookings (
    id uuid PRIMARY KEY REFERENCES occupancies (id),
    code text NOT NULL UNIQUE,
    access_token_hash text NOT NULL UNIQUE,
    status text NOT NULL CHECK (status IN ('pending', 'confirmed', 'expired', 'cancelled')),
    payment_status text NOT NULL CHECK (payment_status IN ('awaiting_method', 'cash_due')),
    price_cents integer NOT NULL CHECK (price_cents >= 0),
    customer_name text,
    customer_phone text,
    customer_email text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    confirmed_at timestamptz,
    CHECK (status <> 'confirmed' OR (
        customer_name IS NOT NULL AND customer_phone IS NOT NULL AND customer_email IS NOT NULL
        AND confirmed_at IS NOT NULL
    ))
);
