import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFlashPhoto } from './flashPhoto';

const PHOTO = Buffer.from('flash photo one');
const PHOTO_MD5 = '0f7502d5dc163e35a8c142037c5c268f';

test('a downloaded flash photo with the expected checksum is accepted, whatever the case of the checksum', () => {
  assert.equal(checkFlashPhoto(PHOTO, PHOTO_MD5), PHOTO);
  assert.equal(checkFlashPhoto(PHOTO, PHOTO_MD5.toUpperCase()), PHOTO);
});

test('a download that is not the picture the message named is refused', () => {
  assert.throws(() => checkFlashPhoto(Buffer.from('some other picture'), PHOTO_MD5), /checksum/);
});

test('a picture over the size Telegram takes as a photo is refused before it is uploaded', () => {
  assert.throws(() => checkFlashPhoto(Buffer.alloc(10 * 1024 * 1024 + 1), PHOTO_MD5), /too large/);
});
