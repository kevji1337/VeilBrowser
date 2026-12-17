import crypto from 'node:crypto';
import fs from 'node:fs';
import { getConfig } from './config';

const ALGO = 'aes-256-gcm';
const PREFIX = 'enc:v1:';

function getMasterKey(customKeyPath?: string): Buffer {
  if (process.env.ANTY_MASTER_KEY && process.env.ANTY_MASTER_KEY.trim().length > 0) {
    return crypto.createHash('sha256').update(process.env.ANTY_MASTER_KEY.trim()).digest();
  }

  const keyPath = customKeyPath || getConfig().masterKeyPath;
  if (fs.existsSync(keyPath)) {
    const hex = fs.readFileSync(keyPath, 'utf8').trim();
    if (hex.length === 64) {
      return Buffer.from(hex, 'hex');
    }
  }

  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyPath, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  return key;
}

export function encryptSecret(plaintext: string | null | undefined, keyPath?: string): string | null {
  if (!plaintext) return null;
  const key = getMasterKey(keyPath);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored: string | null | undefined, keyPath?: string): string | null {
  if (!stored) return null;
  if (!stored.startsWith(PREFIX)) {
    return stored;
  }
  const rest = stored.slice(PREFIX.length);
  const [ivB64, tagB64, dataB64] = rest.split(':');
  if (!ivB64 || !tagB64 || !dataB64) return null;

  const key = getMasterKey(keyPath);
  const decipher = crypto.createDecipheriv(ALGO, key, Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}
