ALTER TABLE businesses RENAME COLUMN nave_enabled TO mercadopago_enabled;
ALTER TABLE nave_payments RENAME TO online_payments;
ALTER TABLE nave_balance_refunds RENAME TO online_balance_refunds;

ALTER TABLE online_payments
    ADD COLUMN provider text NOT NULL DEFAULT 'nave' CHECK (provider IN ('nave', 'mercadopago')),
    DROP CONSTRAINT nave_payments_payment_id_key,
    DROP CONSTRAINT nave_payments_request_id_key,
    ADD UNIQUE (provider, payment_id),
    ADD UNIQUE (provider, request_id);
