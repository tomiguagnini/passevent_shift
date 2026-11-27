ALTER TABLE businesses ADD COLUMN nave_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE bookings
    DROP CONSTRAINT bookings_payment_status_check,
    ADD CONSTRAINT bookings_payment_status_check CHECK (payment_status IN (
        'awaiting_method', 'cash_due', 'cash_paid', 'online_pending', 'online_paid', 'online_refunded'
    ));

CREATE TABLE nave_payments (
    booking_id uuid PRIMARY KEY REFERENCES bookings (id) ON DELETE CASCADE,
    order_id bigint GENERATED ALWAYS AS IDENTITY (START WITH 1000000000000) UNIQUE,
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    request_id text UNIQUE,
    payment_id text UNIQUE,
    checkout_url text,
    status text NOT NULL DEFAULT 'starting' CHECK (status IN (
        'starting', 'pending', 'rejected', 'approved', 'late_approved', 'cancelled',
        'refund_pending', 'refunded', 'partially_refunded', 'charged_back'
    )),
    provider_updated_at timestamptz,
    refund_requested_by uuid REFERENCES administrators (id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX nave_payments_reconciliation
    ON nave_payments (updated_at) WHERE status = 'refund_pending' AND payment_id IS NOT NULL;
