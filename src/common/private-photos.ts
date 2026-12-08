import { randomUUID } from 'crypto';
import { mkdir, unlink, writeFile } from 'fs/promises';
import { join, resolve } from 'path';
import { AppException } from './exceptions/app.exception';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * Photos kept in private folders that are never served statically.
 * ponytail: local disk, so one server only. Move to private object storage to run several hosts.
 */
export function photoDirectory(folder: string): string {
  return resolve(process.env.UPLOADS_DIR || join(process.cwd(), 'uploads'), folder);
}

/** Writes a JPG or PNG and returns its new file name. */
export async function savePhoto(folder: string, data?: Buffer): Promise<string> {
  // The type comes from the file's first bytes, never from its name or the client's say-so.
  const jpg = !!data && data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  const png = !!data?.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (!data || !(jpg || png)) {
    throw new AppException('BAD_REQUEST', 'Upload a JPG or PNG photo.', 400);
  }
  const fileName = `${randomUUID()}.${jpg ? 'jpg' : 'png'}`;
  const directory = photoDirectory(folder);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, fileName), data, { mode: 0o600 });
  return fileName;
}

export async function removePhoto(folder: string, fileName: string): Promise<void> {
  await unlink(join(photoDirectory(folder), fileName)).catch(() => undefined);
}
