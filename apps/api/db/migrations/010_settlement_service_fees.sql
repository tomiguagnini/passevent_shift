ALTER TABLE businesses
    ADD COLUMN settlement_service_fixed_cents bigint NOT NULL DEFAULT 0
        CHECK (settlement_service_fixed_cents BETWEEN 0 AND 9007199254740991),
    ADD COLUMN settlement_service_rate_bps integer NOT NULL DEFAULT 0
        CHECK (settlement_service_rate_bps BETWEEN 0 AND 10000),
    ADD CONSTRAINT businesses_single_service_fee
        CHECK (settlement_service_fixed_cents = 0 OR settlement_service_rate_bps = 0);

ALTER TABLE settlement_closings
    ADD COLUMN service_fixed_cents bigint NOT NULL DEFAULT 0
        CHECK (service_fixed_cents BETWEEN 0 AND 9007199254740991),
    ADD COLUMN service_rate_bps integer NOT NULL DEFAULT 0
        CHECK (service_rate_bps BETWEEN 0 AND 10000),
    ADD COLUMN service_fee_cents bigint NOT NULL DEFAULT 0
        CHECK (service_fee_cents BETWEEN 0 AND 9007199254740991),
    ADD CONSTRAINT settlement_closings_single_service_fee
        CHECK (service_fixed_cents = 0 OR service_rate_bps = 0);
