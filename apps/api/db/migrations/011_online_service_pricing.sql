ALTER TABLE businesses
    ADD COLUMN online_service_visible_rate_bps integer
        CHECK (online_service_visible_rate_bps BETWEEN 1 AND 10000);

CREATE TABLE online_service_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    internal_rate_bps integer NOT NULL DEFAULT 0 CHECK (internal_rate_bps BETWEEN 0 AND 10000)
);

INSERT INTO online_service_settings DEFAULT VALUES;

ALTER TABLE bookings
    ADD COLUMN online_service_rate_bps integer CHECK (online_service_rate_bps BETWEEN 0 AND 10000),
    ADD COLUMN online_service_visible boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT bookings_visible_service_requires_rate
        CHECK (NOT online_service_visible OR COALESCE(online_service_rate_bps, 0) > 0);

ALTER TABLE settlement_movements
    ADD COLUMN online_service_fee_cents bigint NOT NULL DEFAULT 0
        CHECK (abs(online_service_fee_cents) <= gross_cents),
    DROP CONSTRAINT settlement_movements_check3,
    ADD CONSTRAINT settlement_movements_service_fee_direction CHECK (
        (kind IN ('payment', 'cash_commission') AND online_service_fee_cents >= 0)
        OR (kind IN ('refund', 'chargeback') AND online_service_fee_cents <= 0)
    ),
    ADD CONSTRAINT settlement_movements_club_net CHECK (
        club_net_cents = CASE WHEN kind IN ('refund', 'chargeback') THEN -gross_cents ELSE gross_cents END
          - CASE WHEN provider_fee_bearer = 'club' THEN provider_fee_cents ELSE 0 END
          - platform_fee_cents - online_service_fee_cents
    );

ALTER TABLE settlement_closing_lines
    ADD COLUMN online_service_fee_cents bigint NOT NULL DEFAULT 0;
