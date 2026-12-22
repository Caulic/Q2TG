import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announceQqRecall, pickRecalledMessage } from './qqRecall';

// Stands in for the Telegram chat: records every call made to it, in order.
const chat = () => {
  const calls: Array<[string, unknown]> = [];
  return {
    calls,
    sendMessage: async (params: unknown) => void calls.push(['sendMessage', params]),
    editMessages: async (params: unknown) => void calls.push(['editMessages', params]),
    deleteMessages: async (messageId: unknown) => void calls.push(['deleteMessages', messageId]),
  };
};

test('a message recalled on QQ stays on Telegram and gets a silent reply saying so', async () => {
  const tg = chat();

  await announceQqRecall(tg, { tgMsgId: 27, tgMessageText: 'hello' }, false);

  assert.deepEqual(tg.calls, [
    ['sendMessage', { message: '<i>远端消息被撤回</i>', replyTo: 27, silent: true }],
  ]);
});

test('with the strike-through switch on, the message is edited as before and no reply is sent', async () => {
  const tg = chat();

  await announceQqRecall(tg, { tgMsgId: 27, tgMessageText: 'hello' }, true);

  assert.deepEqual(tg.calls, [
    ['editMessages', { message: 27, text: '<del>hello</del>\n<i>此消息已删除</i>', parseMode: 'html' }],
  ]);
});

test('when one QQ message became several Telegram messages, the earliest one is the one to answer', () => {
  const picked = pickRecalledMessage([{ tgMsgId: 31 }, { tgMsgId: 29 }, { tgMsgId: 30 }]);

  assert.equal(picked.tgMsgId, 29);
});

test('a QQ message that was never forwarded gives nothing to answer', () => {
  assert.equal(pickRecalledMessage([]), undefined);
});
