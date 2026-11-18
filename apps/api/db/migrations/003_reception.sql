ALTER TABLE occupancies ADD COLUMN title text;

ALTER TABLE bookings
    ALTER COLUMN access_token_hash DROP NOT NULL,
    DROP CONSTRAINT bookings_payment_status_check,
    ADD CONSTRAINT bookings_payment_status_check
        CHECK (payment_status IN ('awaiting_method', 'cash_due', 'cash_paid')),
    ADD COLUMN source text NOT NULL DEFAULT 'web' CHECK (source IN ('web', 'manual')),
    ADD COLUMN created_by uuid REFERENCES administrators (id),
    ADD COLUMN cancelled_at timestamptz,
    ADD COLUMN cancelled_by uuid REFERENCES administrators (id),
    ADD COLUMN cancellation_reason text CHECK (length(cancellation_reason) <= 250),
    ADD CONSTRAINT bookings_source_fields CHECK (
        (source = 'web' AND access_token_hash IS NOT NULL)
        OR (source = 'manual' AND access_token_hash IS NULL AND created_by IS NOT NULL)
    );

CREATE TABLE cash_receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL REFERENCES businesses (id),
    booking_id uuid NOT NULL UNIQUE REFERENCES bookings (id),
    amount_cents integer NOT NULL CHECK (amount_cents >= 0),
    collected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    collected_by uuid NOT NULL REFERENCES administrators (id)
);

CREATE INDEX cash_receipts_business_collection ON cash_receipts (business_id, collected_at);
