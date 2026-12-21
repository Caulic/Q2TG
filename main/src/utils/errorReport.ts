// An error report is written while something has already gone wrong, so writing it must stay cheap
// whatever the failed message was carrying. JSON.stringify on its own turns every byte of a Buffer
// into a JSON number: a video that failed to upload took the whole process down that way.

const MAX_VALUES = 5000;
const MAX_STRING_LENGTH = 2000;
const TRUNCATED = '[truncated]';

const binary = (bytes: number) => `[binary data, ${bytes} bytes]`;

const isArrayBuffer = (value: object): value is ArrayBuffer | SharedArrayBuffer =>
  value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer);

function summarize(value: unknown, ancestors: object[], budget: { left: number }): unknown {
  if (budget.left <= 0) return TRUNCATED;
  budget.left--;

  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}… [${value.length - MAX_STRING_LENGTH} more characters]`
      : value;
  }
  if (value === null || typeof value !== 'object') return value;

  // Checked before toJSON: Buffer has one, and it is the expensive part.
  if (ArrayBuffer.isView(value)) return binary(value.byteLength);
  if (isArrayBuffer(value)) return binary(value.byteLength);

  if (ancestors.includes(value)) return '[circular]';
  const path = [...ancestors, value];

  if (typeof (value as { toJSON?: unknown }).toJSON === 'function') {
    return summarize((value as { toJSON: () => unknown }).toJSON(), path, budget);
  }
  if (Array.isArray(value)) {
    const items: unknown[] = [];
    for (const item of value) {
      if (budget.left <= 0) {
        items.push(TRUNCATED);
        break;
      }
      items.push(summarize(item, path, budget));
    }
    return items;
  }
  const fields: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (budget.left <= 0) {
      fields[TRUNCATED] = true;
      break;
    }
    fields[key] = summarize(field, path, budget);
  }
  return fields;
}

/** JSON for an error report: binary data by size only, long strings shortened, bounded in total. */
export function stringifyErrorReport(report: unknown): string {
  return JSON.stringify(summarize(report, [], { left: MAX_VALUES }));
}

// A QQ chat object holds the client it came from, and the client holds the WebSocket address with
// its token. The report is uploaded to a pastebin, so only the chat's own plain fields go in.
function plainFields(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, field]) => field === null || !['object', 'function'].includes(typeof field)));
}

export function buildForwardErrorReport(parts: { error: unknown; event: unknown; messageToSend: unknown }): string {
  const { error, messageToSend } = parts;
  let event = parts.event;
  if (event && typeof event === 'object' && 'chat' in event) {
    event = { ...event, chat: plainFields(event.chat) };
  }
  return stringifyErrorReport({ error, event, messageToSend });
}
