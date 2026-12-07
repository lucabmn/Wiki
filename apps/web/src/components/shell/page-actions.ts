import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { subtreeIds, type TreePage } from "./page-tree.ts";

/** Input of a space's sidebar tree; the private area's tree leaves AI memory out (it has its own screen). */
export const treeInput = (spaceId: string, personal = false) =>
  personal ? { spaceId, memories: false } : { spaceId };

const treeKey = (spaceId: string, personal: boolean) =>
  orpc.page.tree.queryKey({ input: treeInput(spaceId, personal) });

/** Ids of the signed-in user's favourite pages. */
export function useFavoriteIds(): ReadonlySet<string> {
  const { data } = useQuery({ ...orpc.me.favorites.queryOptions(), staleTime: 60_000 });
  return useMemo(() => new Set((data ?? []).map((p) => p.id)), [data]);
}

/** Everything the sidebar tree can do to a page; each action updates the UI before the server answers. */
export function usePageActions(spaceId: string, { personal = false }: { personal?: boolean } = {}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const setTree = (update: (pages: TreePage[]) => TreePage[]) => {
    const previous = queryClient.getQueryData<TreePage[]>(treeKey(spaceId, personal));
    if (previous) queryClient.setQueryData(treeKey(spaceId, personal), update(previous));
    return previous;
  };
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: treeKey(spaceId, personal) }),
      queryClient.invalidateQueries({ queryKey: orpc.space.key() }),
      personal ? queryClient.invalidateQueries({ queryKey: orpc.notes.key() }) : undefined,
    ]);

  const createChild = useMutation({
    mutationFn: (parentId: string | null) => client.page.create({ spaceId, parentId, title: "" }),
    onSuccess: async (created) => {
      await refresh();
      await navigate({ href: `/pages/${created.id}?edit=1` });
    },
    onError: (error) =>
      toast.add({ title: m.shell_page_toast_not_created(), description: errorMessage(error), type: "error" }),
  });

  const rename = useMutation({
    mutationFn: async ({ id, title }: { id: string; title: string }) => {
      const current = await client.page.get({ id });
      return client.page.update({ id, version: current.version, title });
    },
    onMutate: ({ id, title }) => ({
      previous: setTree((pages) => pages.map((p) => (p.id === id ? { ...p, title } : p))),
    }),
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(treeKey(spaceId, personal), context.previous);
      toast.add({ title: m.shell_page_toast_not_renamed(), description: errorMessage(error), type: "error" });
    },
    onSettled: (_data, _error, { id }) =>
      Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: orpc.page.get.key({ input: { id } }) }),
      ]),
  });

  const favorite = useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => client.page.setFavorite({ id, on }),
    onSuccess: (_data, { on }) =>
      toast.add({ title: on ? m.shell_page_toast_favorite_added() : m.shell_page_toast_favorite_removed() }),
    onError: (error) =>
      toast.add({
        title: m.shell_page_toast_favorite_failed(),
        description: errorMessage(error),
        type: "error",
      }),
    onSettled: (_data, _error, { id }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.me.favorites.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.page.get.key({ input: { id } }) }),
      ]),
  });

  const trash = useMutation({
    mutationFn: ({ id }: { id: string; title: string }) => client.page.trash({ id }),
    onMutate: ({ id }) => {
      const previous = queryClient.getQueryData<TreePage[]>(treeKey(spaceId, personal));
      if (previous) {
        const gone = subtreeIds(previous, id);
        queryClient.setQueryData(
          treeKey(spaceId, personal),
          previous.filter((p) => !gone.has(p.id)),
        );
      }
      return { previous };
    },
    onSuccess: () => toast.add({ title: m.shell_page_toast_trashed() }),
    onError: (error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(treeKey(spaceId, personal), context.previous);
      toast.add({
        title: m.shell_page_toast_not_trashed(),
        description: errorMessage(error),
        type: "error",
      });
    },
    onSettled: () =>
      Promise.all([
        refresh(),
        queryClient.invalidateQueries({ queryKey: orpc.page.trashList.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.me.key() }),
        queryClient.invalidateQueries({ queryKey: orpc.page.recentlyUpdated.key() }),
      ]),
  });

  return { createChild, rename, favorite, trash, setTree, refresh };
}

export function pageUrl(id: string) {
  return `${window.location.origin}/pages/${id}`;
}

export async function copyPageLink(id: string) {
  try {
    await navigator.clipboard.writeText(pageUrl(id));
    toast.add({ title: m.shell_page_toast_link_copied() });
  } catch {
    toast.add({ title: m.shell_page_toast_link_not_copied(), description: pageUrl(id), type: "error" });
  }
}
