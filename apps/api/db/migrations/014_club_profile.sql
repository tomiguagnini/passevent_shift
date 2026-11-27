ALTER TABLE businesses
  ADD COLUMN description text CHECK (char_length(description) <= 600),
  ADD COLUMN photo_jpeg bytea CHECK (octet_length(photo_jpeg) BETWEEN 11 AND 2097152),
  ADD COLUMN photo_version uuid,
  ADD CONSTRAINT businesses_photo_version_check CHECK ((photo_jpeg IS NULL) = (photo_version IS NULL));
