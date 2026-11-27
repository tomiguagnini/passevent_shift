import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import { QueryTypes } from 'sequelize';
import { z } from 'zod';
import { db } from '../../db.js';
import { AppError } from '../../errors.js';
import { requireAdmin, requireBusinessAccess } from '../auth/access.js';
import { cloudinaryConfig, discardClubPhoto, uploadClubPhoto } from './cloudinary.js';
import { businessProfileColumns, type BusinessProfile } from './store.js';

const photoLimit = 2 * 1024 * 1024;
const maxPhotoEdge = 1200;

export const clubNameInput = z.string({ error: 'Ingresá el nombre del club.' }).trim()
  .min(1, 'Ingresá el nombre del club.').max(80, 'Usá hasta 80 caracteres.')
  .regex(/^[^\u0000-\u001f\u007f]+$/u, 'Revisá el nombre del club.');

const profileInput = z.strictObject({
  name: clubNameInput,
  description: z.string({ error: 'Ingresá una descripción de texto.' }).trim()
    .max(600, 'Usá hasta 600 caracteres.').regex(/^[\P{Cc}\r\n\t]*$/u, 'Revisá el texto de la descripción.').nullable(),
  photo: z.string().min(1, 'Elegí una foto válida.')
    .max(4 * Math.ceil(photoLimit / 3), 'La foto es demasiado grande.').nullable().optional(),
});

function isJpeg(data: Buffer) {
  if (data.length < 11 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) return false;
  for (let offset = 2; offset + 8 < data.length;) {
    if (data[offset] !== 0xff) return false;
    const marker = data[offset + 1];
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + length + 2 > data.length) return false;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = data.readUInt16BE(offset + 5);
      const width = data.readUInt16BE(offset + 7);
      return length >= 8 && width > 0 && height > 0 && width <= maxPhotoEdge && height <= maxPhotoEdge;
    }
    if (marker === 0xda) return false;
    offset += length + 2;
  }
  return false;
}

function decodePhoto(encoded: string) {
  const photo = Buffer.from(encoded, 'base64');
  if (photo.length > photoLimit || photo.toString('base64') !== encoded || !isJpeg(photo)) {
    throw new AppError(400, 'INVALID_CLUB_PHOTO', 'Revisá la foto del club.', {
      photo: 'Elegí una imagen válida en JPG, PNG o WebP.',
    });
  }
  return photo;
}

export const businessProfileRouter = Router();

type UpdatedProfile = BusinessProfile & { previousPhotoUrl: string | null; previousPhotoVersion: string | null };

async function updateProfile(bind: {
  businessId: string; name: string; description: string | null; changePhoto: boolean;
  photoJpeg: Buffer | null; photoUrl: string | null; photoVersion: string | null;
}) {
  const [updated] = await db.query<UpdatedProfile>(`
    WITH previous AS (
      SELECT id, photo_cloudinary_url AS old_url, photo_version AS old_version
      FROM businesses WHERE id = $businessId FOR UPDATE
    )
    UPDATE businesses AS b SET name = $name, description = $description,
      photo_jpeg = CASE WHEN $changePhoto THEN $photoJpeg::bytea ELSE b.photo_jpeg END,
      photo_cloudinary_url = CASE WHEN $changePhoto THEN $photoUrl ELSE b.photo_cloudinary_url END,
      photo_version = CASE WHEN $changePhoto THEN $photoVersion::uuid ELSE b.photo_version END
    FROM previous WHERE b.id = previous.id
    RETURNING ${businessProfileColumns}, old_url AS "previousPhotoUrl", old_version AS "previousPhotoVersion"
  `, { type: QueryTypes.SELECT, bind });
  if (!updated) throw new AppError(404, 'BUSINESS_NOT_FOUND', 'No encontramos el club.');
  return updated;
}

async function discardUnattachedPhoto(settings: ReturnType<typeof cloudinaryConfig>, businessId: string, version: string) {
  try {
    // A connection can fail after PostgreSQL has committed the reference.
    const [attached] = await db.query('SELECT 1 FROM businesses WHERE id = $businessId AND photo_version = $version', {
      bind: { businessId, version }, type: QueryTypes.SELECT,
    });
    if (!attached) await discardClubPhoto(settings, version);
  } catch {
    console.warn('No se pudo comprobar si una foto de Cloudinary quedó asociada.', version);
  }
}

businessProfileRouter.patch('/:businessId/profile', requireAdmin, async (request, response, next) => {
  response.locals.businessId = await requireBusinessAccess(response.locals.adminId, request.params.businessId);
  next();
}, express.json({ limit: '3mb', inflate: false }), async (request, response) => {
  const parsed = profileInput.safeParse(request.body);
  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    throw new AppError(400, 'INVALID_CLUB_PROFILE', 'Revisá los datos del perfil.', Object.fromEntries(
      Object.entries(fieldErrors).map(([field, [message]]) => [field, message]),
    ));
  }

  const { name, description, photo } = parsed.data;
  const businessId: string = response.locals.businessId;
  const changePhoto = photo !== undefined;
  const photoJpeg = photo ? decodePhoto(photo) : null;
  const photoVersion = photoJpeg ? randomUUID() : null;
  const settings = changePhoto ? cloudinaryConfig() : undefined;
  const photoUrl = settings && photoVersion && photo ? await uploadClubPhoto(settings, photoVersion, photo) : null;

  let updated: UpdatedProfile;
  try {
    updated = await updateProfile({
      businessId, name, description: description || null, changePhoto,
      photoJpeg: photoUrl ? null : photoJpeg, photoUrl, photoVersion,
    });
  } catch (error) {
    if (photoUrl && photoVersion) void discardUnattachedPhoto(settings, businessId, photoVersion);
    throw error;
  }
  const { previousPhotoUrl, previousPhotoVersion, ...profile } = updated;
  if (changePhoto && previousPhotoUrl && previousPhotoVersion) {
    void discardClubPhoto(settings, previousPhotoVersion, previousPhotoUrl);
  }
  response.json(profile);
});

export const publicBusinessPhotoRouter = Router();

publicBusinessPhotoRouter.get('/:slug/photo/:version', async (request, response) => {
  const version = z.uuid().safeParse(request.params.version);
  if (!version.success) throw new AppError(404, 'PHOTO_NOT_FOUND', 'No encontramos la foto del club.');
  const [result] = await db.query<{ photo: Buffer; url: null } | { photo: null; url: string }>(
    'SELECT photo_jpeg AS photo, photo_cloudinary_url AS url FROM businesses WHERE slug = $slug AND photo_version = $version',
    { type: QueryTypes.SELECT, bind: { slug: request.params.slug, version: version.data } },
  );
  if (!result) throw new AppError(404, 'PHOTO_NOT_FOUND', 'No encontramos la foto del club.');
  if (result.url) response.redirect(result.url);
  else response.type('image/jpeg').send(result.photo);
});
