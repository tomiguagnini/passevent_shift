import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const keyLength = 64;
const scryptOptions = { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const hashPattern = /^scrypt-v1\$([0-9a-f]{32})\$([0-9a-f]{128})$/;
const dummySalt = '2f9248cf1efee3874426c8952ea416c4';

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, scryptOptions, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await derive(password, salt);
  return `scrypt-v1$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, passwordHash?: string): Promise<boolean> {
  const parsed = passwordHash?.match(hashPattern);
  const key = await derive(password, parsed?.[1] ?? dummySalt);
  return Boolean(parsed?.[2] && timingSafeEqual(key, Buffer.from(parsed[2], 'hex')));
}
