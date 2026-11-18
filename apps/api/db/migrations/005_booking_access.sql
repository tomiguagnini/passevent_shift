CREATE EXTENSION IF NOT EXISTS unaccent;

ALTER TABLE businesses
    ADD COLUMN customer_cancel_minutes integer CHECK (customer_cancel_minutes BETWEEN 0 AND 10080);

ALTER TABLE bookings
    ADD COLUMN cancelled_by_customer boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT bookings_customer_cancellation CHECK (
        NOT cancelled_by_customer
        OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND cancelled_by IS NULL)
    );
