import axios from 'axios';
import { Friend, Group } from '../client/QQClient';
import * as https from 'node:https';
import { downloadOrSpill, TempFile } from './spillDownload';

export function getAvatarUrl(room: number | bigint | Friend | Group): string {
  if (!room) return '';
  if (typeof room === 'object' && 'uin' in room) {
    room = room.uin;
  }
  if (typeof room === 'object' && 'gid' in room) {
    room = -room.gid;
  }
  return room < 0 ?
    `https://p.qlogo.cn/gh/${-room}/${-room}/0` :
    `https://q1.qlogo.cn/g?b=qq&nk=${room}&s=0`;
}

export function getImageUrlByMd5(md5: string) {
  return 'https://gchat.qpic.cn/gchatpic_new/0/0-0-' + md5.toUpperCase() + '/0';
}

export function getBigFaceUrl(file: string) {
  return `https://gxh.vip.qq.com/club/item/parcel/item/${file.substring(0, 2)}/${file.substring(0, 32)}/300x300.png`;
}

const httpsAgent = new https.Agent({
  rejectUnauthorized: false,
});

export async function fetchFile(url: string): Promise<Buffer> {
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    httpsAgent,
  });
  return res.data;
}

// gramjs 只接受 20MB 以下的内存文件（更大的必须给路径），整段读进内存也会挤占宿主机内存
export const MAX_IN_MEMORY_DOWNLOAD = 16 * 1024 * 1024;

/** 小文件返回 Buffer，超过 MAX_IN_MEMORY_DOWNLOAD 的边下边写到 openTemp 给的临时文件里 */
export function fetchFileOrSpill<T extends TempFile>(url: string, openTemp: () => Promise<T>) {
  return downloadOrSpill(url, { limit: MAX_IN_MEMORY_DOWNLOAD, openTemp, httpsAgent });
}

export function getAvatar(room: number | Friend | Group) {
  return fetchFile(getAvatarUrl(room));
}

export function isContainsUrl(msg: string): boolean {
  return msg.includes('https://') || msg.includes('http://');
}
