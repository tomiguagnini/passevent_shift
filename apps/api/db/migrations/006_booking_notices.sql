CREATE TABLE booking_notices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id uuid NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('confirmed', 'cancelled')),
    recipient_email text NOT NULL,
    booking_code text NOT NULL,
    club_name text NOT NULL,
    resource_name text NOT NULL,
    starts_at timestamptz NOT NULL,
    time_zone text NOT NULL,
    payment_status text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed')),
    attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    lease_id uuid,
    lease_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    sent_at timestamptz,
    delivery_channel text CHECK (delivery_channel IN ('preview', 'smtp')),
    UNIQUE (booking_id, kind),
    CHECK ((status = 'sending' AND lease_id IS NOT NULL AND lease_until IS NOT NULL)
        OR (status <> 'sending' AND lease_id IS NULL AND lease_until IS NULL)),
    CHECK ((status = 'sent' AND sent_at IS NOT NULL AND delivery_channel IS NOT NULL)
        OR (status <> 'sent' AND sent_at IS NULL AND delivery_channel IS NULL))
);

CREATE INDEX booking_notices_pending ON booking_notices (available_at, created_at, id)
    WHERE status = 'pending';

CREATE INDEX booking_notices_leases ON booking_notices (lease_until)
    WHERE status = 'sending';
