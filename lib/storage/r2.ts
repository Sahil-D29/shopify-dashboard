import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl as presign } from '@aws-sdk/s3-request-presigner';

/**
 * Cloudflare R2 (S3-compatible) object storage for chat media and the media library.
 *
 * Env: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET.
 * Files are private; they are shared through short-lived signed URLs (Meta fetches
 * outgoing media from one, the app shows media through /api/media/<key>).
 */
let client: S3Client | null = null;

export function isStorageConfigured(): boolean {
  return !!(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET);
}

function s3(): S3Client {
  if (!isStorageConfigured()) {
    throw new Error('Media storage is not configured (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET).');
  }
  client ??= new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    },
  });
  return client;
}

const bucket = () => process.env.R2_BUCKET!;

export async function putObject(key: string, body: Buffer | Uint8Array, contentType: string, fileName?: string): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: body,
      ContentType: contentType,
      ...(fileName ? { ContentDisposition: `inline; filename="${fileName.replace(/["\\\r\n]/g, '_')}"` } : {}),
    }),
  );
}

export async function getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
  return presign(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: expiresInSeconds });
}

export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

/** Stored on Message.mediaUrl / MediaAsset to mark an object in our bucket. */
export const R2_PREFIX = 'r2:';
export const toStoredRef = (key: string) => `${R2_PREFIX}${key}`;
export const fromStoredRef = (ref: string | null | undefined) => (ref?.startsWith(R2_PREFIX) ? ref.slice(R2_PREFIX.length) : null);

/** A key belongs to a store only if it lives under that store's folder (and has no path tricks). */
export function keyBelongsToStore(key: string, storeId: string): boolean {
  if (!key || !storeId || key.includes('..') || key.includes('\\') || key.startsWith('/')) return false;
  return key.startsWith(`stores/${storeId}/`);
}

export { mediaViewPath } from './media-path';
