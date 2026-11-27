CREATE TABLE club_transfers (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL REFERENCES businesses(id),
    request_id uuid NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN 1 AND 9007199254740991),
    transferred_on date NOT NULL,
    reference text NOT NULL CHECK (length(btrim(reference)) BETWEEN 1 AND 160),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_by uuid NOT NULL REFERENCES administrators(id),
    UNIQUE (business_id, request_id)
);
CREATE INDEX club_transfers_business_date ON club_transfers (business_id, transferred_on DESC, created_at DESC);

ALTER TABLE businesses ALTER COLUMN cash_commission_rate_bps SET DEFAULT 0;
UPDATE businesses SET cash_commission_rate_bps = 0 WHERE cash_commission_rate_bps <> 0;

ALTER TABLE nave_payments
    ADD COLUMN balance_refund_incomplete boolean NOT NULL DEFAULT false;

UPDATE nave_payments SET balance_refund_incomplete = true WHERE status = 'partially_refunded';

CREATE TABLE nave_balance_refunds (
    booking_id uuid NOT NULL REFERENCES nave_payments(booking_id) ON DELETE CASCADE,
    cumulative_cents bigint NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents > 0 AND amount_cents <= cumulative_cents),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (booking_id, cumulative_cents)
);

INSERT INTO nave_balance_refunds (booking_id, cumulative_cents, amount_cents, recorded_at)
SELECT p.booking_id, p.amount_cents, p.amount_cents, COALESCE(b.cancelled_at, p.updated_at)
FROM nave_payments p JOIN bookings b ON b.id = p.booking_id
WHERE p.status IN ('refunded', 'charged_back') AND b.confirmed_at IS NOT NULL;
