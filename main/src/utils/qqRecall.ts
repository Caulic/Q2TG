// What happens on the Telegram side when a message is recalled on the QQ side:
// the forwarded copy stays, and a reply under it says it was recalled.

export const REMOTE_RECALL_NOTICE = '远端消息被撤回';

/** The part of a forwarded-message record that recall handling needs. */
export type ForwardedMessage = {
  tgMsgId: number;
  tgMessageText?: string | null;
  ignoreDelete?: boolean | null;
};

/** The part of a Telegram chat that recall handling uses. */
export type RecallTarget = {
  sendMessage(params: { message: string; replyTo: number; silent: boolean }): Promise<unknown>;
  editMessages(params: { message: number; text: string; parseMode: 'html' }): Promise<unknown>;
};

/** One QQ message can be forwarded as several Telegram messages; the earliest one stands for it. */
export const pickRecalledMessage = <T extends ForwardedMessage>(records: T[]): T | undefined =>
  records.reduce<T | undefined>((first, record) => (!first || record.tgMsgId < first.tgMsgId ? record : first), undefined);

/**
 * @param strikeThrough the DISABLE_DELETE_MESSAGE switch: strike the text through in place instead of replying
 */
export const announceQqRecall = async (tg: RecallTarget, record: ForwardedMessage, strikeThrough: boolean) => {
  if (strikeThrough) {
    await tg.editMessages({
      message: record.tgMsgId,
      text: `<del>${record.tgMessageText}</del>\n<i>此消息已删除</i>`,
      parseMode: 'html',
    });
    return;
  }
  await tg.sendMessage({
    message: `<i>${REMOTE_RECALL_NOTICE}</i>`,
    replyTo: record.tgMsgId,
    silent: true,
  });
};
