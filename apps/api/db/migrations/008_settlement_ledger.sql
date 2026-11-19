CREATE TABLE settlement_deposits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider text NOT NULL CHECK (provider <> 'cash'),
    reference text NOT NULL,
    credited_on date NOT NULL,
    currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
    amount_cents bigint NOT NULL CHECK (amount_cents BETWEEN -9007199254740991 AND 9007199254740991),
    computed_cents bigint NOT NULL CHECK (computed_cents BETWEEN -9007199254740991 AND 9007199254740991),
    status text NOT NULL CHECK (status IN ('review', 'reconciled')),
    requested_references text[] NOT NULL CHECK (cardinality(requested_references) > 0),
    missing_references text[] NOT NULL,
    conflicting_references text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_by uuid NOT NULL REFERENCES administrators(id),
    reconciled_at timestamptz,
    reconciled_by uuid REFERENCES administrators(id),
    UNIQUE (provider, reference),
    UNIQUE (id, provider),
    CHECK ((status = 'review' AND reconciled_by IS NULL AND reconciled_at IS NULL)
        OR (status = 'reconciled' AND reconciled_by IS NOT NULL AND reconciled_at IS NOT NULL
          AND amount_cents = computed_cents AND cardinality(missing_references) = 0 AND cardinality(conflicting_references) = 0))
);

CREATE INDEX settlement_deposits_credit ON settlement_deposits (credited_on DESC, created_at DESC, id);

CREATE TABLE settlement_movements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL REFERENCES businesses(id),
    booking_id uuid NOT NULL REFERENCES bookings(id),
    provider text NOT NULL,
    reference text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('payment', 'refund', 'chargeback', 'cash_commission')),
    original_movement_id uuid REFERENCES settlement_movements(id),
    cash_receipt_id uuid REFERENCES cash_receipts(id),
    occurred_at timestamptz NOT NULL,
    currency text NOT NULL DEFAULT 'ARS' CHECK (currency = 'ARS'),
    gross_cents bigint NOT NULL CHECK (gross_cents BETWEEN 0 AND 9007199254740991),
    provider_fee_cents bigint NOT NULL CHECK (provider_fee_cents BETWEEN 0 AND 9007199254740991),
    provider_fee_bearer text NOT NULL CHECK (provider_fee_bearer IN ('club', 'passevent')),
    platform_fee_cents bigint NOT NULL CHECK (platform_fee_cents BETWEEN 0 AND 9007199254740991),
    bank_net_cents bigint NOT NULL CHECK (bank_net_cents BETWEEN -9007199254740991 AND 9007199254740991),
    club_net_cents bigint NOT NULL CHECK (club_net_cents BETWEEN -9007199254740991 AND 9007199254740991),
    deposit_id uuid,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    created_by uuid NOT NULL REFERENCES administrators(id),
    FOREIGN KEY (deposit_id, provider) REFERENCES settlement_deposits(id, provider),
    UNIQUE (provider, reference),
    UNIQUE (cash_receipt_id),
    CHECK ((kind = 'cash_commission' AND provider = 'cash' AND cash_receipt_id IS NOT NULL AND deposit_id IS NULL
          AND gross_cents = 0 AND provider_fee_cents = 0 AND platform_fee_cents > 0)
        OR (kind <> 'cash_commission' AND provider <> 'cash' AND cash_receipt_id IS NULL AND gross_cents > 0)),
    CHECK ((kind IN ('refund', 'chargeback')) = (original_movement_id IS NOT NULL)),
    CHECK (bank_net_cents = CASE WHEN kind IN ('refund', 'chargeback') THEN -gross_cents ELSE gross_cents END - provider_fee_cents),
    CHECK (club_net_cents = CASE WHEN kind IN ('refund', 'chargeback') THEN -gross_cents ELSE gross_cents END
        - CASE WHEN provider_fee_bearer = 'club' THEN provider_fee_cents ELSE 0 END - platform_fee_cents)
);

CREATE UNIQUE INDEX settlement_movements_single_payment ON settlement_movements (booking_id) WHERE kind = 'payment';
CREATE INDEX settlement_movements_original ON settlement_movements (original_movement_id) WHERE original_movement_id IS NOT NULL;
CREATE INDEX settlement_movements_deposit ON settlement_movements (deposit_id) WHERE deposit_id IS NOT NULL;
CREATE INDEX settlement_movements_club_time ON settlement_movements (business_id, occurred_at);
CREATE INDEX settlement_movements_time ON settlement_movements (occurred_at DESC, id);
