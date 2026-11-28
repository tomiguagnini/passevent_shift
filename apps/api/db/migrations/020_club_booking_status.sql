ALTER TABLE businesses
    ADD COLUMN booking_paused_by_club boolean NOT NULL DEFAULT false,
    ADD COLUMN booking_paused_by_operator boolean NOT NULL DEFAULT false,
    ADD COLUMN booking_closed_by_operator boolean NOT NULL DEFAULT false;
