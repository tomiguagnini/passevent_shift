CREATE TABLE platform_operators (
    administrator_id uuid PRIMARY KEY REFERENCES administrators (id) ON DELETE CASCADE,
    granted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE businesses
    ADD COLUMN settlement_frequency text NOT NULL DEFAULT 'weekly'
        CHECK (settlement_frequency IN ('daily', 'weekly', 'monthly'));

ALTER TABLE bookings
    DROP CONSTRAINT bookings_payment_status_check,
    ADD CONSTRAINT bookings_payment_status_check
        CHECK (payment_status IN ('awaiting_method', 'cash_due', 'cash_paid', 'online_paid'));
