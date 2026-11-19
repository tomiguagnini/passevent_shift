CREATE TABLE settlement_closings (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL REFERENCES businesses (id),
    period_from date NOT NULL,
    period_to date NOT NULL CHECK (period_to >= period_from),
    request_id uuid NOT NULL,
    preview_token text NOT NULL CHECK (preview_token ~ '^[a-f0-9]{64}$'),
    status text NOT NULL CHECK (status IN ('pending_transfer', 'transferred', 'balanced')),
    net_cents bigint NOT NULL CHECK (net_cents >= 0),
    closed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    closed_by uuid NOT NULL REFERENCES administrators (id),
    transferred_on date,
    transferred_amount_cents bigint,
    transfer_reference text,
    transferred_at timestamptz,
    transferred_by uuid REFERENCES administrators (id),
    UNIQUE (business_id, request_id),
    CHECK ((status = 'balanced' AND net_cents = 0) OR (status <> 'balanced' AND net_cents > 0)),
    CHECK (
      (status = 'transferred' AND transferred_on IS NOT NULL AND transferred_amount_cents IS NOT NULL
        AND transferred_amount_cents = net_cents AND transfer_reference IS NOT NULL
        AND length(btrim(transfer_reference)) BETWEEN 1 AND 160
        AND transferred_at IS NOT NULL AND transferred_by IS NOT NULL)
      OR (status <> 'transferred' AND transferred_on IS NULL AND transferred_amount_cents IS NULL
        AND transfer_reference IS NULL AND transferred_at IS NULL AND transferred_by IS NULL)
    )
);

CREATE UNIQUE INDEX settlement_closings_bank_reference
    ON settlement_closings (lower(transfer_reference)) WHERE transfer_reference IS NOT NULL;
CREATE INDEX settlement_closings_business_period ON settlement_closings (business_id, period_to DESC, id);
CREATE INDEX settlement_closings_business_transfer ON settlement_closings (business_id, transferred_on)
    WHERE transferred_on IS NOT NULL;

CREATE TABLE settlement_closing_lines (
    movement_id uuid PRIMARY KEY REFERENCES settlement_movements (id),
    closing_id uuid NOT NULL REFERENCES settlement_closings (id),
    booking_code text NOT NULL,
    resource_name text NOT NULL,
    starts_at timestamptz NOT NULL,
    occurred_at timestamptz NOT NULL,
    effective_on date NOT NULL,
    provider text NOT NULL,
    reference text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('payment', 'refund', 'chargeback', 'cash_commission')),
    gross_cents bigint NOT NULL CHECK (gross_cents >= 0),
    provider_fee_cents bigint NOT NULL CHECK (provider_fee_cents >= 0),
    provider_fee_bearer text NOT NULL CHECK (provider_fee_bearer IN ('club', 'passevent')),
    platform_fee_cents bigint NOT NULL CHECK (platform_fee_cents >= 0),
    net_cents bigint NOT NULL
);

CREATE INDEX settlement_closing_lines_closing ON settlement_closing_lines (closing_id, effective_on, movement_id);
