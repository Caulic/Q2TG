import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFlashPlaceholder, resolveFlashPhoto } from './flashPhoto';

const PLACEHOLDER = '[闪照]请使用新版手机QQ查看闪照。';
const SENDER = 'u_test_sender', ME = 'u_test_me';
const MD5_A = 'aa'.repeat(16), MD5_B = 'bb'.repeat(16);

// message_id is a hash LLBot derives from both accounts and `random`. The ids below were computed outside this code base.
const FIRST = { message_id: 1679983673, message_seq: 144, random: 1234567 };
const SECOND = { message_id: 1047704607, message_seq: 145, random: 7654321 };
const BIG_RANDOM = { message_id: 2146941692, message_seq: 146, random: 4000000001 };

// Just enough protobuf writing to build messages shaped like the real sample.
const varint = (value: number | bigint) => {
  const out: number[] = [];
  let rest = BigInt(value);
  do {
    out.push(Number(rest & 0x7fn) | (rest > 0x7fn ? 0x80 : 0));
    rest >>= 7n;
  } while (rest);
  return Buffer.from(out);
};
const uint = (field: number, value: number | bigint) => Buffer.concat([varint(field << 3), varint(value)]);
const bytes = (field: number, value: Buffer | string) => {
  const data = Buffer.from(value as any);
  return Buffer.concat([varint((field << 3) | 2), varint(data.length), data]);
};
const nest = (field: number, ...parts: Buffer[]) => bytes(field, Buffer.concat(parts));

const TIME = 1766368207;
const textElem = (text: string) => nest(2, nest(1, bytes(1, text)));
const flashElem = (md5: string) => nest(2, nest(53,
  uint(1, 3),
  nest(2, nest(2, bytes(1, `${md5}.png`), uint(2, 799167), bytes(7, Buffer.from(md5, 'hex')), uint(8, 2622), uint(9, 1966))),
));
const rawMessage = (seq: number, random: number, elems: Buffer[]) => Buffer.concat([
  nest(1, bytes(2, SENDER), bytes(6, ME)),
  nest(2, uint(1, 166), uint(4, random), uint(5, 2468), uint(6, TIME), uint(11, seq)),
  nest(3, nest(1, nest(1, uint(1, 0)), ...elems)),
]);
const flashMessage = (event: { message_seq: number; random: number }, md5: string) =>
  rawMessage(event.message_seq, event.random, [flashElem(md5), textElem(PLACEHOLDER)]);

// Bytes cross the WebSocket as JSON, the way LLBot sends them: {type: 'Buffer', data: [...]}
const overTheWire = (value: unknown) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const record = (seq: number, chatType = 1) => ({ msgId: '1', msgSeq: seq, peer: { chatType, peerUid: SENDER } });

const llbot = (answers: { record: (id: number) => unknown; messages: (from: number, to: number) => Buffer[] }) => {
  const calls: Array<[string, string, unknown[]]> = [];
  const call = async (apiClass: string, method: string, args: any[]) => {
    calls.push([apiClass, method, args]);
    if (`${apiClass}.${method}` === 'store.getMsgInfoByShortId') return overTheWire(answers.record(args[0]));
    if (`${apiClass}.${method}` === 'qqProtocol.getC2CMessages') return overTheWire({ retcode: 0, messages: answers.messages(args[1], args[2]) });
    throw new Error(`unexpected call ${apiClass}.${method}`);
  };
  return { calls, call };
};
const FAST = { attempts: 3, retryDelay: 1, timeout: 1000 };

test('only a message made of exactly the placeholder text is treated as a flash photo', () => {
  assert.equal(isFlashPlaceholder([{ type: 'text', data: { text: PLACEHOLDER } }]), true);
  assert.equal(isFlashPlaceholder([{ type: 'text', data: { text: `看这个 ${PLACEHOLDER}` } }]), false);
  assert.equal(isFlashPlaceholder([{ type: 'text', data: { text: PLACEHOLDER } }, { type: 'face', data: { id: '1' } }]), false);
  assert.equal(isFlashPlaceholder([{ type: 'image', data: { file: 'a.png' } }]), false);
  assert.equal(isFlashPlaceholder([]), false);
});

test('the picture checksum is read from the one raw message with the sequence of the event', async () => {
  const { call, calls } = llbot({ record: () => record(144), messages: () => [flashMessage(FIRST, MD5_A)] });

  assert.equal(await resolveFlashPhoto(call, FIRST, FAST), MD5_A);
  assert.deepEqual(calls, [
    ['store', 'getMsgInfoByShortId', [FIRST.message_id]],
    ['qqProtocol', 'getC2CMessages', [SENDER, 144, 144]],
  ]);
});

test('a random above 2^31 still gives the matching message id', async () => {
  const { call } = llbot({ record: () => record(146), messages: () => [flashMessage(BIG_RANDOM, MD5_A)] });

  assert.equal(await resolveFlashPhoto(call, BIG_RANDOM, FAST), MD5_A);
});

test('two flash photos sent in the same second each get their own picture, even when the answers arrive in reverse', async () => {
  const stored: Record<number, Buffer> = { 144: flashMessage(FIRST, MD5_A), 145: flashMessage(SECOND, MD5_B) };
  const { call } = llbot({
    record: id => record(id === FIRST.message_id ? 144 : 145),
    messages: from => [stored[from]],
  });
  const slowFirst = async (apiClass: string, method: string, args: any[]) => {
    const answer = await call(apiClass, method, args);
    if (method === 'getC2CMessages' && args[1] === 144) await new Promise(resolve => setTimeout(resolve, 30));
    return answer;
  };

  const [first, second] = await Promise.all([
    resolveFlashPhoto(slowFirst, FIRST, FAST),
    resolveFlashPhoto(slowFirst, SECOND, FAST),
  ]);

  assert.equal(first, MD5_A);
  assert.equal(second, MD5_B);
});

test('a raw message with another sequence is refused', async () => {
  const { call } = llbot({ record: () => record(144), messages: () => [rawMessage(145, FIRST.random, [flashElem(MD5_B), textElem(PLACEHOLDER)])] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /sequence/);
});

test('a raw message that does not hash to the message id of the event is refused', async () => {
  const { call } = llbot({ record: () => record(144), messages: () => [rawMessage(144, SECOND.random, [flashElem(MD5_B), textElem(PLACEHOLDER)])] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /message id/);
});

test('when the record behind the message id disagrees with the event, nothing is fetched', async () => {
  const { call, calls } = llbot({ record: () => record(145), messages: () => [flashMessage(SECOND, MD5_B)] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /sequence/);
  assert.equal(calls.length, 1);
});

test('more than one raw message for the sequence is refused', async () => {
  const { call } = llbot({ record: () => record(144), messages: () => [flashMessage(FIRST, MD5_A), flashMessage(SECOND, MD5_B)] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /exactly one/);
});

test('someone typing the placeholder text by hand is not taken for a flash photo', async () => {
  const { call } = llbot({ record: () => record(144), messages: () => [rawMessage(144, FIRST.random, [textElem(PLACEHOLDER)])] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /no flash photo/);
});

test('a message that is not stored yet is asked for again', async () => {
  let asked = 0, fetched = 0;
  const { call } = llbot({
    record: () => ++asked === 1 ? undefined : record(144),
    messages: () => ++fetched === 1 ? [] : [flashMessage(FIRST, MD5_A)],
  });

  assert.equal(await resolveFlashPhoto(call, FIRST, FAST), MD5_A);
});

test('a message that never shows up is given up after the last attempt', async () => {
  const { call, calls } = llbot({ record: () => undefined, messages: () => [] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /not available/);
  assert.equal(calls.length, 3);
});

test('an LLBot that never answers does not hold the message for longer than the timeout', async () => {
  await assert.rejects(resolveFlashPhoto(() => new Promise(() => undefined), FIRST, { ...FAST, timeout: 20 }), /timed out/);
});

test('a truncated raw message is refused instead of being half read', async () => {
  const whole = flashMessage(FIRST, MD5_A);
  const { call } = llbot({ record: () => record(144), messages: () => [whole.subarray(0, whole.length - 3)] });

  await assert.rejects(resolveFlashPhoto(call, FIRST, FAST), /malformed/);
});
