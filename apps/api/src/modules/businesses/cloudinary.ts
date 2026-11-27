import { z } from 'zod';
import { AppError } from '../../errors.js';

const apiOrigin = 'https://api.cloudinary.com';
export const cloudinaryDeliveryOrigin = 'https://res.cloudinary.com';

export function cloudinaryConfig() {
  const value = process.env.CLOUDINARY_URL?.trim();
  if (!value) return undefined;

  try {
    const url = new URL(value);
    if (url.protocol === 'cloudinary:' && /^[a-z0-9_-]+$/i.test(url.hostname)
      && url.username && url.password && !url.port && !url.search && !url.hash
      && (!url.pathname || url.pathname === '/')) {
      const key = decodeURIComponent(url.username);
      const secret = decodeURIComponent(url.password);
      if (!key.includes(':')) {
        const credentials = Buffer.from(`${key}:${secret}`).toString('base64');
        return { cloudName: url.hostname, authorization: `Basic ${credentials}` };
      }
    }
  } catch {
    // The URL contains a secret. Report only the expected format.
  }
  throw new Error('CLOUDINARY_URL debe tener el formato cloudinary://API_KEY:API_SECRET@CLOUD_NAME.');
}

type CloudinaryConfig = NonNullable<ReturnType<typeof cloudinaryConfig>>;

function photoPublicId(version: string) {
  return `passevent-shift/clubs/${version}`;
}

function deliveryBase({ cloudName }: CloudinaryConfig) {
  return `${cloudinaryDeliveryOrigin}/${cloudName}/image/upload/`;
}

function uploadError() {
  return new AppError(502, 'CLUB_PHOTO_UPLOAD_FAILED', 'No pudimos subir la foto del club. Volvé a intentar.');
}

async function cloudinaryRequest<T>(
  settings: CloudinaryConfig, action: 'upload' | 'destroy', fields: Record<string, string>, schema: z.ZodType<T>,
) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  const response = await fetch(`${apiOrigin}/v1_1/${settings.cloudName}/image/${action}`, {
    method: 'POST', headers: { Authorization: settings.authorization, Accept: 'application/json' },
    body, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error('Cloudinary rechazó la operación.');
  return schema.parse(await response.json());
}

const uploadedPhoto = z.object({
  public_id: z.string(),
  version: z.int().positive(),
  format: z.enum(['jpg', 'jpeg']),
});
const deletedPhoto = z.object({ result: z.enum(['ok', 'not found']) });

export async function uploadClubPhoto(settings: CloudinaryConfig, version: string, encodedJpeg: string) {
  const publicId = photoPublicId(version);
  try {
    const photo = await cloudinaryRequest(settings, 'upload', {
      file: `data:image/jpeg;base64,${encodedJpeg}`, public_id: publicId, overwrite: 'false', type: 'upload',
    }, uploadedPhoto);
    if (photo.public_id === publicId) {
      return `${deliveryBase(settings)}v${photo.version}/${publicId}.${photo.format}`;
    }
  } catch {
    // The provider may have accepted the file before the connection failed.
  }
  void discardClubPhoto(settings, version);
  throw uploadError();
}

export async function discardClubPhoto(settings: CloudinaryConfig | undefined, version: string, url?: string) {
  if (!settings || (url && !url.startsWith(deliveryBase(settings)))) {
    console.warn('No se pudo retirar una foto de Cloudinary con la configuración actual.', version);
    return;
  }
  try {
    await cloudinaryRequest(settings, 'destroy', {
      public_id: photoPublicId(version), type: 'upload', invalidate: 'true',
    }, deletedPhoto);
  } catch {
    console.warn('Cloudinary no confirmó el retiro de la foto.', version);
  }
}
