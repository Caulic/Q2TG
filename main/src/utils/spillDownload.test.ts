import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fsP from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { collectOrSpill, downloadOrSpill } from './spillDownload';

let dir: string;
let opened: string[];
let server: http.Server;
let baseUrl: string;

// Real temporary files, the way tmp-promise hands them out: a path plus a cleanup.
const openTemp = async () => {
  const file = path.join(dir, `spill-${opened.length}.tmp`);
  await fsP.writeFile(file, '');
  opened.push(file);
  return { path: file, cleanup: () => fsP.unlink(file) };
};

const exists = (file: string) => fsP.access(file).then(() => true, () => false);

const pattern = (length: number) => Buffer.from(Uint8Array.from({ length }, (_, i) => i % 251));

async function* inChunks(data: Buffer, chunkSize: number, failAfter = Infinity) {
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    if (offset >= failAfter) throw new Error('connection reset');
    yield data.subarray(offset, offset + chunkSize);
  }
}

before(async () => {
  dir = await fsP.mkdtemp(path.join(os.tmpdir(), 'spill-test-'));
  server = http.createServer((req, res) => {
    const size = Number(new URL(req.url, 'http://localhost').searchParams.get('size'));
    if (!size) {
      res.writeHead(404).end('not here');
      return;
    }
    // No content-length: the size is only known once the body has been read.
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end(pattern(size));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  await fsP.rm(dir, { recursive: true, force: true });
});

test('a download within the limit stays in memory and no file is made', async () => {
  opened = [];
  const data = pattern(1000);

  const result = await collectOrSpill(inChunks(data, 300), 4096, openTemp);

  assert.ok('buffer' in result);
  assert.ok(result.buffer.equals(data));
  assert.deepEqual(opened, []);
});

test('a download of exactly the limit stays in memory', async () => {
  opened = [];
  const data = pattern(4096);

  const result = await collectOrSpill(inChunks(data, 1000), 4096, openTemp);

  assert.ok('buffer' in result);
  assert.equal(result.buffer.length, 4096);
});

test('a download over the limit ends up in a file, complete and in order', async () => {
  opened = [];
  const data = pattern(10_000);

  const result = await collectOrSpill(inChunks(data, 300), 4096, openTemp);

  assert.ok('file' in result);
  assert.equal(result.size, 10_000);
  assert.equal(result.file.path, opened[0]);
  assert.ok((await fsP.readFile(result.file.path)).equals(data));
});

test('when a download breaks off after the file was started, the file is removed and the error passed on', async () => {
  opened = [];
  const data = pattern(10_000);

  await assert.rejects(collectOrSpill(inChunks(data, 300, 6000), 4096, openTemp), /connection reset/);

  assert.equal(opened.length, 1);
  assert.equal(await exists(opened[0]), false);
});

test('a small http response comes back as a buffer', async () => {
  opened = [];

  const result = await downloadOrSpill(`${baseUrl}/video?size=2000`, { limit: 64 * 1024, openTemp });

  assert.ok('buffer' in result);
  assert.ok(result.buffer.equals(pattern(2000)));
});

test('a large http response is written to a file', async () => {
  opened = [];
  const size = 3 * 1024 * 1024;

  const result = await downloadOrSpill(`${baseUrl}/video?size=${size}`, { limit: 64 * 1024, openTemp });

  assert.ok('file' in result);
  assert.equal(result.size, size);
  assert.ok((await fsP.readFile(result.file.path)).equals(pattern(size)));
});

test('an http error status is an error, not a file', async () => {
  opened = [];

  await assert.rejects(downloadOrSpill(`${baseUrl}/missing`, { limit: 64 * 1024, openTemp }), /404/);

  assert.deepEqual(opened, []);
});
