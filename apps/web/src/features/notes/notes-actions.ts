import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

/** The signed-in person's private space (created on first use). */
export const personalSpaceQuery = orpc.notes.space.queryOptions({ staleTime: 5 * 60_000 });

/** The new-note shortcut as shown in tooltips and hints. */
export const newNoteKeys = () => m.notes_new_shortcut();

/** True for the new-note shortcut: Ctrl+Alt+N (⌘⌥N on a Mac), by key position so layouts do not matter. */
export const isNewNoteShortcut = (event: KeyboardEvent) =>
  (event.ctrlKey || event.metaKey) && event.altKey && !event.shiftKey && event.code === "KeyN";

/** Creates an empty private note (optionally inside another) and opens it for writing. */
export function useNewNote() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: (parentId: string | null = null) => client.notes.create({ title: "", parentId }),
    onSuccess: async (created) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.notes.key() }),
      ]);
      await navigate({ href: `/pages/${created.id}?edit=1` });
    },
    onError: (error) =>
      toast.add({ title: m.notes_toast_not_created(), description: errorMessage(error), type: "error" }),
  });
}

/** Ctrl+Alt+N anywhere in the app starts a new note. Mounted once in the shell. */
export function useNewNoteShortcut() {
  const newNote = useNewNote();
  const { mutate, isPending } = newNote;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isNewNoteShortcut(event)) return;
      event.preventDefault();
      if (!isPending) mutate(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mutate, isPending]);
}
