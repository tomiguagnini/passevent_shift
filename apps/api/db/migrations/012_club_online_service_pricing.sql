ALTER TABLE businesses
    DROP CONSTRAINT businesses_online_service_visible_rate_bps_check,
    ADD COLUMN online_service_mode text NOT NULL DEFAULT 'internal'
        CHECK (online_service_mode IN ('visible', 'internal'));

ALTER TABLE businesses RENAME COLUMN online_service_visible_rate_bps TO online_service_rate_bps;

UPDATE businesses
SET online_service_mode = CASE WHEN online_service_rate_bps IS NULL THEN 'internal' ELSE 'visible' END,
    online_service_rate_bps = COALESCE(online_service_rate_bps, pricing.internal_rate_bps)
FROM online_service_settings AS pricing;

ALTER TABLE businesses
    ALTER COLUMN online_service_rate_bps SET NOT NULL,
    ALTER COLUMN online_service_rate_bps SET DEFAULT 0,
    ADD CONSTRAINT businesses_online_service_rate_bps_range CHECK (online_service_rate_bps BETWEEN 0 AND 10000);

DROP TABLE online_service_settings;
