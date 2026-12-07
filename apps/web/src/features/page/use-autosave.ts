import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { ORPCError } from "@orpc/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errorMessage as errorText } from "#/lib/errors.ts";
import { client } from "#/lib/orpc.ts";

export type SaveStatus = "idle" | "pending" | "saving" | "saved" | "offline" | "conflict" | "error";
export type PagePatch = { title?: string; icon?: string | null; content?: TiptapNode };
type SavedRecord = Awaited<ReturnType<typeof client.page.update>>;

const DEBOUNCE_MS = 900;
const RETRY_MS = [2_000, 5_000, 10_000, 30_000];
/** keepalive requests may carry at most 64 KiB; bigger leftovers rely on the leave prompt instead. */
const KEEPALIVE_LIMIT = 60_000;

const isEmpty = (patch: PagePatch) => Object.keys(patch).length === 0;

/**
 * Debounced saving with the page's optimistic `version`. Edits are merged into one pending patch;
 * a failed save keeps it (newer edits win) and retries when the network is back. A version
 * mismatch stops saving and reports a conflict for the person to resolve.
 */
export function useAutosave(pageId: string, initialVersion: number, onSaved: (record: SavedRecord) => void) {
  const [status, setStatusState] = useState<SaveStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const statusRef = useRef<SaveStatus>("idle");
  const version = useRef(initialVersion);
  const pending = useRef<PagePatch>({});
  const inflight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const retries = useRef(0);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    onSavedRef.current = onSaved;
  }, [onSaved]);
  const sendRef = useRef<() => Promise<boolean>>(async () => true);

  const setStatus = useCallback((next: SaveStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const send = useCallback(async (): Promise<boolean> => {
    while (inflight.current) await inflight.current;
    if (isEmpty(pending.current)) return true;
    if (statusRef.current === "conflict") return false;
    const patch = pending.current;
    pending.current = {};
    setStatus("saving");
    const attempt = client.page
      .update({ id: pageId, version: version.current, ...patch })
      .then((record) => {
        version.current = record.version;
        retries.current = 0;
        setErrorMessage(null);
        onSavedRef.current(record);
        setStatus(isEmpty(pending.current) ? "saved" : "pending");
        return true;
      })
      .catch((error: unknown) => {
        pending.current = { ...patch, ...pending.current };
        if (error instanceof ORPCError && error.code === "CONFLICT") {
          setStatus("conflict");
        } else if (error instanceof ORPCError && error.status < 500) {
          setErrorMessage(errorText(error, m.page_save_failed()));
          setStatus("error");
        } else {
          setStatus("offline");
          const delay = RETRY_MS[Math.min(retries.current++, RETRY_MS.length - 1)];
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => void sendRef.current(), delay);
        }
        return false;
      });
    inflight.current = attempt;
    const ok = await attempt;
    inflight.current = null;
    return ok;
  }, [pageId, setStatus]);
  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  /** Queues changes; they are sent after a short pause in typing. */
  const schedule = useCallback(
    (patch: PagePatch) => {
      pending.current = { ...pending.current, ...patch };
      if (statusRef.current === "conflict") return;
      if (statusRef.current !== "offline") setStatus("pending");
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void send(), DEBOUNCE_MS);
    },
    [send, setStatus],
  );

  /** Sends everything now. Resolves true when nothing is left unsaved. */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const ok = await send();
    return ok && isEmpty(pending.current);
  }, [send]);

  /** After a conflict: save `patch` on top of `latestVersion` (theirs stays in the history). */
  const overwrite = useCallback(
    (patch: PagePatch, latestVersion: number) => {
      version.current = latestVersion;
      pending.current = patch;
      setStatus("pending");
      return flush();
    },
    [flush, setStatus],
  );

  /** Drops unsaved changes and continues from `latestVersion` (after loading someone else's copy). */
  const reset = useCallback(
    (latestVersion: number) => {
      window.clearTimeout(timer.current);
      version.current = latestVersion;
      pending.current = {};
      setErrorMessage(null);
      setStatus("idle");
    },
    [setStatus],
  );

  const setVersion = useCallback((next: number) => {
    version.current = next;
  }, []);

  const hasUnsaved = useCallback(() => !isEmpty(pending.current) || inflight.current !== null, []);

  useEffect(() => {
    const online = () => {
      if (statusRef.current === "offline") void send();
    };
    // Last chance when the tab goes away: a keepalive request outlives the page.
    const hide = () => {
      if (isEmpty(pending.current) || statusRef.current === "conflict") return;
      const body = JSON.stringify({ version: version.current, ...pending.current });
      if (body.length > KEEPALIVE_LIMIT) return;
      void fetch(`/api/v1/pages/${encodeURIComponent(pageId)}`, {
        method: "PATCH",
        keepalive: true,
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body,
      }).catch(() => undefined);
      pending.current = {};
    };
    window.addEventListener("online", online);
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", hide);
      window.clearTimeout(timer.current);
    };
  }, [pageId, send]);

  return useMemo(
    () => ({ status, errorMessage, schedule, flush, overwrite, reset, setVersion, hasUnsaved }),
    [status, errorMessage, schedule, flush, overwrite, reset, setVersion, hasUnsaved],
  );
}

export type Autosave = ReturnType<typeof useAutosave>;
