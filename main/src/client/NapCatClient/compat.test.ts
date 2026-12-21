import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forwardNodeRawMessage, normalizeFriendCategories } from './compat';

// Field sets below mirror what each protocol side really returns; the values are made up.

test('a merged-forward node from NapCat keeps the raw_message NapCat sent', () => {
  const node = {
    message_id: 123456,
    message_type: 'group',
    group_id: 20001,
    time: 1700000000,
    sender: { user_id: 10001, nickname: 'Alice', card: 'Al' },
    raw_message: '原样保留 [CQ:image,file=a.png]',
    message: [{ type: 'text', data: { text: '别的内容' } }],
  };

  assert.equal(forwardNodeRawMessage(node), '原样保留 [CQ:image,file=a.png]');
});

test('a merged-forward node from LLBot, which has no raw_message, gets a text summary of its segments', () => {
  const node = {
    content: [
      { type: 'text', data: { text: '看这个' } },
      { type: 'image', data: { file: 'a.png', url: 'https://example.com/a.png', file_size: '1024', subType: 0 } },
      { type: 'at', data: { qq: '10002', name: 'Bob' } },
      { type: 'text', data: { text: ' 在吗' } },
    ],
    sender: { nickname: 'Alice', user_id: 10001 },
    time: 1700000000,
    message_format: 'array',
    message_type: 'group',
  };

  assert.equal(forwardNodeRawMessage(node), '看这个[图片]@Bob 在吗');
});

test('non-text segments in an LLBot merged-forward node are summarised by kind', () => {
  const node = (segment: { type: string; data: Record<string, unknown> }) => ({
    content: [segment],
    sender: { nickname: 'Alice', user_id: 10001 },
    time: 1700000000,
    message_format: 'array',
    message_type: 'private',
  });

  assert.equal(forwardNodeRawMessage(node({ type: 'record', data: { file: 'a.amr' } })), '[语音]');
  assert.equal(forwardNodeRawMessage(node({ type: 'video', data: { file: 'a.mp4' } })), '[视频]');
  assert.equal(forwardNodeRawMessage(node({ type: 'file', data: { file: 'a.zip' } })), '[文件]');
  assert.equal(forwardNodeRawMessage(node({ type: 'face', data: { id: '14' } })), '[表情]');
  assert.equal(forwardNodeRawMessage(node({ type: 'forward', data: { id: 'abc' } })), '[聊天记录]');
  assert.equal(forwardNodeRawMessage(node({ type: 'at', data: { qq: '10002' } })), '@10002');
  assert.equal(forwardNodeRawMessage(node({ type: 'reply', data: { id: '1' } })), '');
  assert.equal(forwardNodeRawMessage(node({ type: 'somethingNew', data: {} })), '[somethingNew]');
});

test('a merged-forward node with neither raw_message nor segments yields an empty string instead of throwing', () => {
  assert.equal(forwardNodeRawMessage({ sender: { nickname: 'Alice', user_id: 10001 }, time: 1700000000 }), '');
});

test('friends grouped the NapCat way (uin / nick) are read', () => {
  const data = [{
    categoryId: 1,
    categorySortId: 0,
    categoryName: '同事',
    categoryMbCount: 1,
    onlineCount: 1,
    buddyList: [{ uin: '10001', uid: 'u_abc', nick: 'Alice', remark: '爱丽丝', categoryId: 1 }],
  }];

  assert.deepEqual(normalizeFriendCategories(data), [
    { name: '同事', friends: [{ uid: 10001, nickname: 'Alice', remark: '爱丽丝' }] },
  ]);
});

test('friends grouped the LLBot way (user_id / nickname) are read', () => {
  const data = [{
    categoryId: 1,
    categorySortId: 0,
    categoryName: '同事',
    categoryMbCount: 2,
    onlineCount: 1,
    buddyList: [
      {
        user_id: 10001, nickname: 'Alice', remark: '爱丽丝', sex: 'female', age: 0, qid: '',
        long_nick: '', birthday_year: 0, birthday_month: 0, birthday_day: 0,
      },
      {
        user_id: 10002, nickname: 'Bob', remark: '', sex: 'male', age: 0, qid: '',
        long_nick: '', birthday_year: 0, birthday_month: 0, birthday_day: 0,
      },
    ],
  }];

  assert.deepEqual(normalizeFriendCategories(data), [
    {
      name: '同事',
      friends: [
        { uid: 10001, nickname: 'Alice', remark: '爱丽丝' },
        { uid: 10002, nickname: 'Bob', remark: '' },
      ],
    },
  ]);
});

test('NapCat\'s misspelled categroyName is still used as the group name', () => {
  const data = [{ categoryId: 1, categroyName: '家人', buddyList: [{ uin: '10001', nick: 'Alice', remark: '' }] }];

  assert.deepEqual(normalizeFriendCategories(data), [
    { name: '家人', friends: [{ uid: 10001, nickname: 'Alice', remark: '' }] },
  ]);
});

test('a flat friend list is grouped by category id, keeping first-seen order', () => {
  const data = [
    { categoryId: 2, categoryName: '朋友', uin: '10003', nick: 'Carol', remark: '' },
    { categoryId: 1, categoryName: '同事', uin: '10001', nickname: 'Alice', remark: '爱丽丝' },
    { categoryId: 2, categoryName: '朋友', uin: '10004', nick: 'Dave', remark: '老戴' },
  ];

  assert.deepEqual(normalizeFriendCategories(data), [
    {
      name: '朋友',
      friends: [
        { uid: 10003, nickname: 'Carol', remark: '' },
        { uid: 10004, nickname: 'Dave', remark: '老戴' },
      ],
    },
    { name: '同事', friends: [{ uid: 10001, nickname: 'Alice', remark: '爱丽丝' }] },
  ]);
});

test('an account with no friend groups yields an empty list instead of throwing', () => {
  assert.deepEqual(normalizeFriendCategories([]), []);
});
