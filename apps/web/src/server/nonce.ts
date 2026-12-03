import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<string>();

export const runWithNonce = <T>(nonce: string, fn: () => T): T => storage.run(nonce, fn);

/** The CSP nonce of the current request (server only). */
export const currentNonce = (): string | undefined => storage.getStore();
