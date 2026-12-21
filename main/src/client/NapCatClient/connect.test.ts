import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForFirstOpen } from './connect';

// The two handler slots of reconnecting-websocket that NapCatClient uses; the tests fire them by hand.
const socket = () => ({ onopen: null as ((e?: unknown) => unknown) | null, onerror: null as ((e: unknown) => unknown) | null });

const settled = async (promise: Promise<unknown>) => {
  let state = 'pending';
  promise.then(() => (state = 'resolved'), () => (state = 'rejected'));
  await new Promise(resolve => setImmediate(resolve));
  return state;
};

test('with keepWaiting, errors before the first open are reported and the wait goes on until it opens', async () => {
  const ws = socket();
  const errors: unknown[] = [];
  const wait = waitForFirstOpen(ws, { keepWaiting: true, onOpen: () => undefined, onError: e => errors.push(e) });

  ws.onerror('refused #1');
  ws.onerror('refused #2');
  assert.equal(await settled(wait), 'pending');

  await ws.onopen();
  assert.equal(await settled(wait), 'resolved');
  assert.deepEqual(errors, ['refused #1', 'refused #2']);
});

test('without keepWaiting, the first error ends the wait', async () => {
  const ws = socket();
  const wait = waitForFirstOpen(ws, { keepWaiting: false, onOpen: () => undefined, onError: () => undefined });

  ws.onerror('refused');

  await assert.rejects(wait, (e) => e === 'refused');
});

test('the wait ends only after onOpen has finished', async () => {
  const ws = socket();
  let finishOnOpen: () => void;
  const onOpen = () => new Promise<void>(resolve => (finishOnOpen = resolve));
  const wait = waitForFirstOpen(ws, { keepWaiting: true, onOpen, onError: () => undefined });

  const opening = ws.onopen();
  assert.equal(await settled(wait), 'pending');

  finishOnOpen();
  await opening;
  assert.equal(await settled(wait), 'resolved');
});

test('onOpen runs again every time the socket reopens', async () => {
  const ws = socket();
  let opens = 0;
  const wait = waitForFirstOpen(ws, { keepWaiting: true, onOpen: () => void opens++, onError: () => undefined });

  await ws.onopen();
  await wait;
  await ws.onopen();

  assert.equal(opens, 2);
});

test('once the socket has opened, later errors are no longer reported here', async () => {
  const ws = socket();
  const wait = waitForFirstOpen(ws, { keepWaiting: true, onOpen: () => undefined, onError: () => undefined });

  await ws.onopen();
  await wait;

  assert.equal(ws.onerror, null);
});
