import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

import { config } from '../config';
import { AppError } from '../utils/typed-errors';

/** Encrypts what must never be readable in the database: AES-256-GCM, key from SECRETS_KEY. */

export const secretsAvailable = (): boolean => !!config.SECRETS_KEY;

function key(): Buffer {
  if (!config.SECRETS_KEY) throw AppError.conflict('SECRETS_KEY is not set on the server');
  return Buffer.from(hkdfSync('sha256', config.SECRETS_KEY, '', 'quant-os secrets v1', 32));
}

/** `purpose` is bound to the result, so a value cannot be moved to another field. */
export function encrypt(text: string, purpose: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv).setAAD(Buffer.from(purpose));
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function decrypt(stored: string, purpose: string): string {
  const raw = Buffer.from(stored, 'base64');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12)).setAAD(Buffer.from(purpose));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw AppError.conflict('A stored secret cannot be read. Was SECRETS_KEY changed?');
  }
}
