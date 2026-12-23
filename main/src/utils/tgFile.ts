// Sending a file from Telegram to QQ. Everything said about it stays in the Telegram chat: whatever is sent to QQ
// is read by the person on the other side.

export interface Notice {
  edit(html: string): Promise<unknown>;
  delete(): Promise<unknown>;
}

export interface FileTransfer {
  /** in bytes, like `limit` */
  size: number;
  limit: number;
  /** Whether to show a notice while the file is on its way. Failures are always shown. */
  showProgress: boolean;
  /** Puts a message into the Telegram chat */
  notify(html: string, silent: boolean): Promise<Notice>;
  openTemp(): Promise<{ path: string; cleanup(): unknown }>;
  download(path: string): Promise<unknown>;
  /** Has to settle only once the QQ side is done with the file */
  upload(path: string): Promise<unknown>;
  onError(error: unknown): void;
  timeout?: number;
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Something to show for whatever was thrown: the OneBot client rejects with a bare string. */
export const describeError = (error: any): string => {
  if (typeof error === 'string') return error || '未知错误';
  if (!error) return '未知错误';
  return error.message || JSON.stringify(error);
};

const withTimeout = async (work: Promise<unknown>, timeout: number) => {
  let timer: NodeJS.Timeout;
  try {
    await Promise.race([
      work,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('等待 QQ 端超时')), timeout);
      }),
    ]);
  }
  finally {
    clearTimeout(timer);
  }
};

/** Returns whether the file reached QQ. Never throws. */
export const transferFile = async (transfer: FileTransfer): Promise<boolean> => {
  // For what happens after the outcome is known, and must not change it
  const tidyUp = async (work: () => unknown) => {
    try {
      await work();
    }
    catch (e) {
      transfer.onError(e);
    }
  };
  // Not being able to show a notice is no reason to hold the file back
  const notify = async (html: string, silent: boolean) => {
    try {
      return await transfer.notify(html, silent);
    }
    catch (e) {
      transfer.onError(e);
    }
  };

  if (transfer.size > transfer.limit) {
    await notify(`<i>文件超过 ${Math.floor(transfer.limit / 1024 / 1024)}MB，没有发送到 QQ</i>`, false);
    return false;
  }

  const progress = transfer.showProgress ? await notify('<i>正在上传到 QQ…</i>', true) : undefined;
  try {
    const temp = await transfer.openTemp();
    try {
      await transfer.download(temp.path);
      await withTimeout(transfer.upload(temp.path), transfer.timeout ?? 30 * 60 * 1000);
    }
    finally {
      await tidyUp(() => temp.cleanup());
    }
  }
  catch (e) {
    transfer.onError(e);
    const text = `<i>文件没有发送到 QQ，上传失败：${escapeHtml(describeError(e))}</i>`;
    try {
      if (!progress) throw new Error('no notice to edit');
      await progress.edit(text);
    }
    catch {
      await notify(text, false);
    }
    return false;
  }
  await tidyUp(() => progress?.delete());
  return true;
};
