ALTER TABLE businesses
    ALTER COLUMN cash_commission_rate_bps SET DEFAULT 1500,
    ALTER COLUMN online_service_rate_bps SET DEFAULT 1500,
    ALTER COLUMN online_service_mode SET DEFAULT 'visible';
