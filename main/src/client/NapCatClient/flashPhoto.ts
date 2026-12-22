// LLBot (9.0.13) reports a flash photo as a line of placeholder text and drops the picture. The raw message still
// has it, and LLBot's debug action can fetch raw messages. Everything here is about being certain that the raw
// message is the one the event was about: on any doubt it throws, and the placeholder text is forwarded instead.

import { createHash } from 'node:crypto';
import { FLASH_PHOTO_PLACEHOLDER } from '../../utils/flashPhoto';

/** Calls `method` of an internal LLBot service, i.e. the `llonebot_debug` action. */
export type DebugCall = (apiClass: string, method: string, args: unknown[]) => Promise<any>;

/** The identifying fields of a OneBot message event. */
export interface FlashEvent {
  /** LLBot's hash over both accounts and the random number the sender gave the message */
  message_id: number;
  /** Position of the message in its chat, assigned by the QQ server */
  message_seq: number;
}

export interface ResolveOptions {
  attempts?: number;
  retryDelay?: number;
  timeout?: number;
}

/** LLBot stores its record of a message without waiting for it, so the event can get here first. */
class NotAvailableYet extends Error {
}

type Field = { no: number; value: bigint | Buffer };

// A reader for protobuf without a schema: field numbers and values are all that is needed.
const readFields = (data: Buffer): Field[] => {
  const fields: Field[] = [];
  let pos = 0;
  const take = (length: number) => {
    if (pos + length > data.length) throw new Error('malformed raw message');
    pos += length;
    return data.subarray(pos - length, pos);
  };
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = take(1)[0];
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return value;
    }
    throw new Error('malformed raw message');
  };
  while (pos < data.length) {
    const key = varint();
    const no = Number(key >> 3n);
    switch (Number(key & 7n)) {
      case 0:
        fields.push({ no, value: varint() });
        break;
      case 1:
        fields.push({ no, value: take(8) });
        break;
      case 2:
        fields.push({ no, value: take(Number(varint())) });
        break;
      case 5:
        fields.push({ no, value: take(4) });
        break;
      default:
        throw new Error('malformed raw message');
    }
  }
  return fields;
};

const allBytes = (fields: Field[], no: number) =>
  fields.filter(it => it.no === no && Buffer.isBuffer(it.value)).map(it => it.value as Buffer);
const child = (fields: Field[], no: number) => readFields(allBytes(fields, no)[0] ?? Buffer.alloc(0));
const text = (fields: Field[], no: number) => allBytes(fields, no)[0]?.toString('utf8') ?? '';
const uint = (fields: Field[], no: number) => fields.find(it => it.no === no && typeof it.value === 'bigint')?.value as bigint | undefined;

/** The same hash LLBot makes a private message's id with; both ends of the chat and the random number go into it. */
const privateMessageId = (chatType: number, uidA: string, uidB: string, random: bigint) => {
  const pair = uidA < uidB ? `${uidA}|${uidB}` : `${uidB}|${uidA}`;
  return createHash('md5').update(`${chatType}-${pair}-${random}`).digest().readInt32BE();
};

/** Checks that `raw` is the message `event` is about and returns the MD5 of the flash photo in it. */
const readFlashPhoto = (raw: Buffer, event: FlashEvent, chatType: number): string => {
  const message = readFields(raw);
  const routing = child(message, 1), head = child(message, 2);

  const seq = uint(head, 11), random = uint(head, 4);
  if (seq === undefined || Number(seq) !== event.message_seq)
    throw new Error('raw message has another sequence than the event');
  if (random === undefined || privateMessageId(chatType, text(routing, 2), text(routing, 6), random) !== event.message_id)
    throw new Error('raw message does not have the message id of the event');

  const elements = allBytes(child(child(message, 3), 1), 2).map(readFields);
  const hasPlaceholder = elements.some(it => text(child(it, 1), 1) === FLASH_PHOTO_PLACEHOLDER);
  const photos = elements
    .map(it => child(it, 53)) // common element
    .filter(it => uint(it, 1) === 3n) // service type 3: flash photo
    .map(it => allBytes(child(child(it, 2), 2), 7)[0]); // private chat picture → MD5
  if (!hasPlaceholder || photos.length !== 1 || photos[0]?.length !== 16)
    throw new Error('raw message has no flash photo in it');
  return photos[0].toString('hex');
};

const resolveOnce = async (call: DebugCall, event: FlashEvent): Promise<string> => {
  const record = await call('store', 'getMsgInfoByShortId', [event.message_id]);
  if (!record) throw new NotAvailableYet('message is not available from LLBot');
  if (record.msgSeq !== event.message_seq)
    throw new Error('the record of the message has another sequence than the event');

  const { chatType, peerUid } = record.peer;
  const reply = await call('qqProtocol', 'getC2CMessages', [peerUid, event.message_seq, event.message_seq]);
  const messages: any[] = reply?.messages ?? [];
  if (!messages.length) throw new NotAvailableYet('message is not available from the QQ server');
  if (messages.length !== 1) throw new Error(`expected exactly one raw message, got ${messages.length}`);
  return readFlashPhoto(Buffer.from(messages[0]), event, chatType);
};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Whether a private message, as reported by LLBot, may be a flash photo. Anyone can type that text, though. */
export const isFlashPlaceholder = (message: any[]): boolean =>
  message.length === 1 && message[0].type === 'text' && message[0].data?.text === FLASH_PHOTO_PLACEHOLDER;

/** MD5 of the flash photo behind a private placeholder message. Throws unless the raw message is certain to be that one. */
export const resolveFlashPhoto = async (
  call: DebugCall, event: FlashEvent, { attempts = 3, retryDelay = 1000, timeout = 15000 }: ResolveOptions = {},
): Promise<string> => {
  let expired = false;
  const resolve = async () => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await resolveOnce(call, event);
      }
      catch (e) {
        // Only a message that is not there yet is worth asking for again; a mismatch stays one.
        if (!(e instanceof NotAvailableYet) || attempt >= attempts || expired) throw e;
      }
      await sleep(retryDelay);
    }
  };
  let timer: NodeJS.Timeout;
  try {
    return await Promise.race([
      resolve(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true;
          reject(new Error('looking up the flash photo timed out'));
        }, timeout);
      }),
    ]);
  }
  finally {
    clearTimeout(timer);
  }
};
