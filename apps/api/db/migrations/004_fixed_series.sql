CREATE TABLE fixed_series (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    resource_id uuid NOT NULL REFERENCES resources (id),
    weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (id, resource_id)
);

CREATE INDEX fixed_series_resource ON fixed_series (resource_id, weekday);

CREATE TABLE fixed_series_terms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    series_id uuid NOT NULL REFERENCES fixed_series (id),
    starts_on date NOT NULL,
    ends_before date CHECK (ends_before > starts_on),
    start_minute integer NOT NULL CHECK (start_minute >= 0),
    end_minute integer NOT NULL CHECK (end_minute <= 1440 AND end_minute > start_minute),
    title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 80),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    superseded_at timestamptz,
    EXCLUDE USING gist (series_id WITH =, daterange(starts_on, ends_before, '[)') WITH &&)
      WHERE (superseded_at IS NULL)
);

CREATE TABLE fixed_series_exceptions (
    series_id uuid NOT NULL REFERENCES fixed_series (id),
    occurrence_date date NOT NULL,
    released boolean NOT NULL,
    start_minute integer,
    end_minute integer,
    title text,
    PRIMARY KEY (series_id, occurrence_date),
    CHECK ((released AND start_minute IS NULL AND end_minute IS NULL AND title IS NULL)
        OR (NOT released AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND title IS NOT NULL
          AND start_minute >= 0 AND end_minute <= 1440 AND end_minute > start_minute
          AND length(trim(title)) BETWEEN 1 AND 80))
);

ALTER TABLE occupancies
    ADD COLUMN series_id uuid,
    ADD COLUMN occurrence_date date,
    ADD FOREIGN KEY (series_id, resource_id) REFERENCES fixed_series (id, resource_id),
    ADD CONSTRAINT occupancy_fixed_fields CHECK (
      (kind = 'fixed' AND series_id IS NOT NULL AND occurrence_date IS NOT NULL AND title IS NOT NULL AND expires_at IS NULL)
      OR (kind <> 'fixed' AND series_id IS NULL AND occurrence_date IS NULL)
    );

CREATE UNIQUE INDEX occupancies_active_fixed_date ON occupancies (series_id, occurrence_date)
    WHERE kind = 'fixed' AND active;

CREATE INDEX occupancies_fixed_resource_date ON occupancies (resource_id, occurrence_date)
    WHERE kind = 'fixed' AND active;
