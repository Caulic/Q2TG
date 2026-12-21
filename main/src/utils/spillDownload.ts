import axios from 'axios';
import fsP from 'node:fs/promises';
import type { Agent } from 'node:https';

export type TempFile = { path: string; cleanup: () => Promise<unknown> };
export type Downloaded<T extends TempFile> = { buffer: Buffer } | { file: T; size: number };

/**
 * Reads a stream into memory while it fits in `limit` bytes. Once it does not, everything read so
 * far and everything still to come goes to a temporary file instead, so memory use stays near `limit`
 * whatever the size of the download.
 */
export async function collectOrSpill<T extends TempFile>(
  chunks: AsyncIterable<Uint8Array>,
  limit: number,
  openTemp: () => Promise<T>,
): Promise<Downloaded<T>> {
  let held: Uint8Array[] = [];
  let size = 0;
  let file: T;
  let handle: fsP.FileHandle;
  try {
    for await (const chunk of chunks) {
      size += chunk.length;
      if (!handle && size <= limit) {
        held.push(chunk);
        continue;
      }
      if (!handle) {
        file = await openTemp();
        handle = await fsP.open(file.path, 'w');
        for (const earlier of held) await handle.writeFile(earlier);
        held = [];
      }
      await handle.writeFile(chunk);
    }
    await handle?.close();
  }
  catch (e) {
    await handle?.close().catch(() => undefined);
    await file?.cleanup().catch(() => undefined);
    throw e;
  }
  return file ? { file, size } : { buffer: Buffer.concat(held) };
}

/** Downloads `url`: a Buffer if the body fits in `limit` bytes, otherwise a temporary file. */
export async function downloadOrSpill<T extends TempFile>(
  url: string,
  options: { limit: number; openTemp: () => Promise<T>; httpsAgent?: Agent },
): Promise<Downloaded<T>> {
  const res = await axios.get(url, { responseType: 'stream', httpsAgent: options.httpsAgent });
  return await collectOrSpill(res.data, options.limit, options.openTemp);
}
