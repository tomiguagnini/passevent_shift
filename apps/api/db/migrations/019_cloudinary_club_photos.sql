ALTER TABLE businesses
  ADD COLUMN photo_cloudinary_url text,
  DROP CONSTRAINT businesses_photo_version_check,
  ADD CONSTRAINT businesses_photo_version_check CHECK (
    num_nonnulls(photo_jpeg, photo_cloudinary_url) = CASE WHEN photo_version IS NULL THEN 0 ELSE 1 END
  );
