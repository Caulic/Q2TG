type OpenableSocket = {
  onopen: ((event?: any) => unknown) | null;
  onerror: ((event: any) => unknown) | null;
};

/**
 * Resolves once the (reconnecting) socket has opened and `onOpen` has run.
 *
 * Without `keepWaiting` the first connection error rejects, which is what the setup wizard needs to
 * tell the owner the address is wrong. At normal start-up that leaves the instance uninitialised for
 * good if the QQ side happens to be down: the socket reconnects later, but nothing is listening any
 * more. With `keepWaiting` errors are only reported and the wait goes on.
 */
export function waitForFirstOpen(ws: OpenableSocket, options: {
  keepWaiting: boolean;
  onOpen: () => unknown;
  onError: (error: unknown) => void;
}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    ws.onopen = async () => {
      ws.onerror = null;
      await options.onOpen();
      resolve();
    };
    ws.onerror = (e) => {
      options.onError(e);
      if (!options.keepWaiting) reject(e);
    };
  });
}
