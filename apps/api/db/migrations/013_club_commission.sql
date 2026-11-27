ALTER TABLE businesses
    ADD COLUMN cash_commission_rate_bps integer NOT NULL DEFAULT 0
        CHECK (cash_commission_rate_bps BETWEEN 0 AND 10000);

ALTER TABLE businesses
    ALTER COLUMN cash_commission_rate_bps SET DEFAULT 1200,
    ALTER COLUMN online_service_rate_bps SET DEFAULT 1200;

ALTER TABLE bookings
    ADD COLUMN cash_commission_rate_bps integer NOT NULL DEFAULT 0
        CHECK (cash_commission_rate_bps BETWEEN 0 AND 10000);
