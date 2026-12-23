import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describeError, FileTransfer, transferFile } from './tgFile';

const MB = 1024 * 1024;
const exists = (file: string) => fs.access(file).then(() => true, () => false);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** A Telegram chat that records what is shown in it, and a real temporary file. */
const setup = (overrides: Partial<FileTransfer> = {}) => {
  const chat: string[] = [], errors: unknown[] = [], received: string[] = [];
  let file = '';
  const transfer: FileTransfer = {
    size: 5,
    limit: 50 * MB,
    showProgress: true,
    notify: async (html, silent) => {
      const at = chat.push(`${silent ? '(silent) ' : ''}${html}`) - 1;
      return {
        edit: async text => { chat[at] = `(edited) ${text}`; },
        delete: async () => { chat[at] = '(deleted)'; },
      };
    },
    openTemp: async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tg-file-test-'));
      file = path.join(dir, 'file');
      return { path: file, cleanup: () => fs.rm(dir, { recursive: true }) };
    },
    download: target => fs.writeFile(target, 'hello'),
    // LLBot looks up the receiver before it opens the file
    upload: async source => {
      await sleep(20);
      received.push(await fs.readFile(source, 'utf8'));
    },
    onError: e => errors.push(e),
    ...overrides,
  };
  return { transfer, chat, errors, received, fileLeft: () => exists(file) };
};

test('the file is still there when the QQ side gets round to reading it, and is removed afterwards', async () => {
  const { transfer, received, errors, fileLeft } = setup();

  assert.equal(await transferFile(transfer), true);
  assert.deepEqual(received, ['hello']);
  assert.deepEqual(errors, []);
  assert.equal(await fileLeft(), false);
});

test('a silent notice is shown during the upload and taken away once it is done', async () => {
  const during: string[] = [];
  const { transfer, chat } = setup({ upload: async () => { during.push(...chat); } });

  await transferFile(transfer);
  assert.deepEqual(during, ['(silent) <i>正在上传到 QQ…</i>']);
  assert.deepEqual(chat, ['(deleted)']);
});

test('a failed upload turns the notice into the reason, reports it, and still removes the file', async () => {
  // the OneBot client rejects with the bare message, not with an Error
  const { transfer, chat, errors, fileLeft } = setup({ upload: () => Promise.reject('no space <left>') });

  assert.equal(await transferFile(transfer), false);
  assert.deepEqual(chat, ['(edited) <i>文件没有发送到 QQ，上传失败：no space &lt;left&gt;</i>']);
  assert.deepEqual(errors, ['no space <left>']);
  assert.equal(await fileLeft(), false);
});

test('a failed download is reported the same way and nothing is uploaded', async () => {
  const { transfer, chat, received, fileLeft } = setup({ download: () => Promise.reject(new Error('download broke')) });

  assert.equal(await transferFile(transfer), false);
  assert.deepEqual(chat, ['(edited) <i>文件没有发送到 QQ，上传失败：download broke</i>']);
  assert.deepEqual(received, []);
  assert.equal(await fileLeft(), false);
});

test('with the progress notice turned off, only a failure is shown', async () => {
  const fine = setup({ showProgress: false });
  await transferFile(fine.transfer);
  assert.deepEqual(fine.chat, []);

  const broken = setup({ showProgress: false, upload: () => Promise.reject(new Error('nope')) });
  await transferFile(broken.transfer);
  assert.deepEqual(broken.chat, ['<i>文件没有发送到 QQ，上传失败：nope</i>']);
});

test('a file over the limit is not fetched at all and the user is told', async () => {
  let opened = false;
  const { transfer, chat, received } = setup({ size: 50 * MB + 1, openTemp: async () => { opened = true; throw new Error('unexpected'); } });

  assert.equal(await transferFile(transfer), false);
  assert.deepEqual(chat, ['<i>文件超过 50MB，没有发送到 QQ</i>']);
  assert.deepEqual(received, []);
  assert.equal(opened, false);
});

test('a notice that cannot be sent or removed does not stop the file', async () => {
  const unsendable = setup({ notify: () => Promise.reject(new Error('no rights')) });
  assert.equal(await transferFile(unsendable.transfer), true);
  assert.deepEqual(unsendable.received, ['hello']);

  const stuck = setup({ notify: async () => ({ edit: async () => undefined, delete: () => Promise.reject(new Error('gone')) }) });
  assert.equal(await transferFile(stuck.transfer), true);
});

test('trouble while tidying up after a sent file is not reported to the user as a failure', async () => {
  const cleanup = setup();
  const openTemp = cleanup.transfer.openTemp;
  cleanup.transfer.openTemp = async () => {
    const temp = await openTemp();
    return { path: temp.path, cleanup: async () => { await temp.cleanup(); throw new Error('cleanup broke'); } };
  };
  assert.equal(await transferFile(cleanup.transfer), true);
  assert.deepEqual(cleanup.chat, ['(deleted)']);
  assert.equal(cleanup.errors.length, 1);

  const notice = setup({ notify: async () => ({ edit: async () => undefined, delete: () => { throw new Error('not a message'); } }) });
  assert.equal(await transferFile(notice.transfer), true);
  assert.equal(notice.errors.length, 1);
});

test('when the notice cannot be edited, the failure is sent as a message of its own', async () => {
  const sent: string[] = [];
  const { transfer } = setup({
    notify: async html => { sent.push(html); return { edit: () => Promise.reject(new Error('gone')), delete: async () => undefined }; },
    upload: () => Promise.reject(new Error('nope')),
  });

  await transferFile(transfer);
  assert.deepEqual(sent, ['<i>正在上传到 QQ…</i>', '<i>文件没有发送到 QQ，上传失败：nope</i>']);
});

test('a QQ side that never answers is given up on', async () => {
  const { transfer, chat, fileLeft } = setup({ upload: () => new Promise(() => undefined), timeout: 20 });

  assert.equal(await transferFile(transfer), false);
  assert.match(chat[0], /等待 QQ 端超时/);
  assert.equal(await fileLeft(), false);
});

test('the reason is readable whatever kind of value was thrown', () => {
  assert.equal(describeError(new Error('a')), 'a');
  assert.equal(describeError('b'), 'b');
  assert.equal(describeError(undefined), '未知错误');
  assert.equal(describeError(''), '未知错误');
  assert.equal(describeError({ code: 1 }), '{"code":1}');
});
