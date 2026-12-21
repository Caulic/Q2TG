import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildForwardErrorReport, stringifyErrorReport } from './errorReport';

const MB = 1024 * 1024;

test('a file held in memory is reported by its size, not by its bytes', () => {
  // What ForwardService puts in a report: gramjs' CustomFile keeps a download in `buffer`.
  const report = {
    error: { message: 'Either one of `buffer` or `filePath` should be specified' },
    messageToSend: {
      file: { name: 'image.mp4', size: 2 * MB, path: '', buffer: Buffer.alloc(2 * MB, 7) },
    },
  };

  const out = stringifyErrorReport(report);

  assert.ok(out.length < 1000, `the report is ${out.length} characters long`);
  assert.deepEqual(JSON.parse(out).messageToSend.file, {
    name: 'image.mp4', size: 2 * MB, path: '', buffer: '[binary data, 2097152 bytes]',
  });
});

test('typed arrays and array buffers are reported by size too', () => {
  const out = stringifyErrorReport({
    bytes: new Uint8Array(4096),
    words: new Uint32Array(1024),
    raw: new ArrayBuffer(512),
  });

  assert.deepEqual(JSON.parse(out), {
    bytes: '[binary data, 4096 bytes]',
    words: '[binary data, 4096 bytes]',
    raw: '[binary data, 512 bytes]',
  });
});

test('ordinary report data comes out the way JSON.stringify gives it', () => {
  const report = {
    error: { message: 'boom', stack: 'Error: boom\n    at somewhere' },
    event: {
      from: { id: 10001, name: 'Alice' },
      message: [{ type: 'text', text: '你好' }, { type: 'image', url: 'https://example.com/a.png' }],
      time: 1700000000,
      atMe: false,
      replyTo: undefined,
      sentAt: new Date('2026-12-21T12:00:00.000Z'),
      nothing: null,
    },
    messageToSend: { message: '<b>Alice</b>:\n你好', linkPreview: false, file: ['https://example.com/a.png'] },
  };

  assert.equal(stringifyErrorReport(report), JSON.stringify(report));
});

test('an object that refers back to itself does not stop the report', () => {
  const chat: any = { gid: 20001, name: '测试群' };
  chat.self = chat;

  const out = stringifyErrorReport({ chat });

  assert.deepEqual(JSON.parse(out), { chat: { gid: 20001, name: '测试群', self: '[circular]' } });
});

test('the same object used in two places is written out both times', () => {
  const sender = { id: 10001, name: 'Alice' };

  const out = stringifyErrorReport({ from: sender, replyTo: { from: sender } });

  assert.deepEqual(JSON.parse(out), { from: sender, replyTo: { from: sender } });
});

test('a bigint does not stop the report', () => {
  const out = stringifyErrorReport({ accessHash: 1234567890123456789n });

  assert.deepEqual(JSON.parse(out), { accessHash: '1234567890123456789' });
});

test('a report with a huge number of values is cut off instead of growing without bound', () => {
  const many = Array.from({ length: 200_000 }, (_, i) => ({ index: i }));

  const out = stringifyErrorReport({ many });

  assert.ok(out.length < 300_000, `the report is ${out.length} characters long`);
  assert.ok(out.includes('[truncated]'));
  assert.deepEqual(JSON.parse(out).many[0], { index: 0 });
});

test('a very long string is shortened', () => {
  const out = stringifyErrorReport({ file: 'base64://' + 'A'.repeat(MB) });

  assert.ok(out.length < 10_000, `the report is ${out.length} characters long`);
  assert.match(JSON.parse(out).file, /^base64:\/\/A+… \[\d+ more characters\]$/);
});

test('a forward error report leaves out the QQ connection held by the chat, and with it the token', () => {
  // NapCatEntity keeps the client it came from; the client keeps the WebSocket address with its token.
  const client = { wsUrl: 'ws://qq-side:3001/?access_token=SECRET-TOKEN', uin: 10000, echoMap: new Map() };
  const event = {
    from: { id: 10001, name: 'Alice' },
    chat: { client, gid: 20001, name: '测试群', fs: { client, gid: 20001 } },
    message: [{ type: 'text', text: '你好' }],
    seq: 42,
  };

  const out = buildForwardErrorReport({ error: { message: 'boom' }, event, messageToSend: { message: '你好' } });

  assert.ok(!out.includes('SECRET-TOKEN'), 'the token is in the report');
  assert.deepEqual(JSON.parse(out), {
    error: { message: 'boom' },
    event: {
      from: { id: 10001, name: 'Alice' },
      chat: { gid: 20001, name: '测试群' },
      message: [{ type: 'text', text: '你好' }],
      seq: 42,
    },
    messageToSend: { message: '你好' },
  });
});

test('a forward error report still sizes up the file that failed to send', () => {
  const out = buildForwardErrorReport({
    error: { message: 'boom' },
    event: { from: { id: 10001, name: 'Alice' }, chat: { gid: 20001, name: '测试群' }, message: [] },
    messageToSend: { file: { name: 'image.mp4', size: 32 * MB, path: '', buffer: Buffer.alloc(32 * MB) } },
  });

  assert.ok(out.length < 1000, `the report is ${out.length} characters long`);
  assert.equal(JSON.parse(out).messageToSend.file.buffer, '[binary data, 33554432 bytes]');
});
