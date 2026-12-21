// Reading of protocol-side responses, kept free of imports so it can be tested on its own.
// NapCat and other OneBot 11 implementations (LLBot) name some fields differently.

export interface FriendInfo {
  uid: number;
  nickname: string;
  remark: string;
}

export interface FriendCategory {
  name: string;
  friends: FriendInfo[];
}

const SEGMENT_LABELS: Record<string, string> = {
  image: '[图片]',
  mface: '[表情]',
  face: '[表情]',
  record: '[语音]',
  video: '[视频]',
  file: '[文件]',
  forward: '[聊天记录]',
  reply: '',
};

const summarizeSegment = (segment: any): string => {
  if (segment.type === 'text') return segment.data?.text ?? '';
  if (segment.type === 'at') return `@${segment.data?.name || segment.data?.qq}`;
  return SEGMENT_LABELS[segment.type] ?? `[${segment.type}]`;
};

/**
 * Text of one record inside a merged-forward message.
 * NapCat sends it as raw_message; LLBot's get_forward_msg only sends the segments.
 */
export const forwardNodeRawMessage = (node: any): string => {
  if (typeof node.raw_message === 'string') return node.raw_message;
  const segments = node.content ?? node.message;
  if (!Array.isArray(segments)) return '';
  return segments.map(summarizeSegment).join('');
};

// NapCat: uin / nick. OneBot 11 standard (LLBot): user_id / nickname.
const friendInfo = (friend: any): FriendInfo => ({
  nickname: friend.nick || friend.nickname,
  uid: Number(friend.uin ?? friend.user_id),
  remark: friend.remark,
});

/** Friend list from get_friends_with_category, which comes back either grouped or flat. */
export const normalizeFriendCategories = (data: any[]): FriendCategory[] => {
  if (!data.length) return [];
  if (data[0].buddyList === undefined) {
    const categories = new Map<number, FriendCategory>();
    for (const it of data) {
      let category = categories.get(it.categoryId);
      if (!category) {
        category = { name: it.categoryName || it.categroyName, friends: [] };
        categories.set(it.categoryId, category);
      }
      category.friends.push(friendInfo(it));
    }
    return Array.from(categories.values());
  }
  return data.map(it => ({
    name: it.categoryName || it.categroyName, // typo in API
    friends: it.buddyList.map(friendInfo),
  }));
};
