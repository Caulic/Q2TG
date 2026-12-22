import { createHash } from 'node:crypto';

// The text QQ puts next to a flash photo for clients that cannot show one.
export const FLASH_PHOTO_PLACEHOLDER = '[闪照]请使用新版手机QQ查看闪照。';

// Telegram refuses anything bigger as a photo, and only photos can be sent under a spoiler cover here.
const MAX_PHOTO_SIZE = 10 * 1024 * 1024;

/** Returns the photo if Telegram can take it and it is the very picture `md5` stands for, throws otherwise. */
export const checkFlashPhoto = (photo: Buffer, md5: string): Buffer => {
  if (photo.length > MAX_PHOTO_SIZE)
    throw new Error(`flash photo is too large for a Telegram photo: ${photo.length} bytes`);
  if (createHash('md5').update(photo).digest('hex') !== md5.toLowerCase())
    throw new Error('downloaded flash photo does not match its checksum');
  return photo;
};
