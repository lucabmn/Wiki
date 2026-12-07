import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { EmptyState } from "@octavo/ui/empty-state";
import { toast } from "@octavo/ui/toast";
import { ArrowCounterClockwise } from "@phosphor-icons/react";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { TopBar } from "#/components/shell/top-bar.tsx";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

export const trashQuery = orpc.page.trashList.queryOptions();

type Item = { id: string; title: string };

export function TrashScreen() {
  const queryClient = useQueryClient();
  const { data: items } = useSuspenseQuery(trashQuery);
  const [confirm, setConfirm] = useState<Item | null>(null);

  const dropFromList = (id: string) => {
    const previous = queryClient.getQueryData(trashQuery.queryKey);
    queryClient.setQueryData(trashQuery.queryKey, (list) => list?.filter((p) => p.id !== id));
    return { previous };
  };
  const rollback = (context: { previous: unknown } | undefined) => {
    if (context?.previous) queryClient.setQueryData(trashQuery.queryKey, context.previous as typeof items);
  };
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: trashQuery.queryKey }),
      queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.space.key() }),
    ]);

  const restore = useMutation({
    mutationFn: (item: Item) => client.page.restore({ id: item.id }),
    onMutate: (item) => dropFromList(item.id),
    onSuccess: () => toast.add({ title: m.trash_toast_restored() }),
    onError: (error, _item, context) => {
      rollback(context);
      toast.add({ title: m.trash_toast_not_restored(), description: errorMessage(error), type: "error" });
    },
    onSettled: refresh,
  });

  const destroy = useMutation({
    mutationFn: (item: Item) => client.page.deletePermanently({ id: item.id }),
    onMutate: (item) => {
      setConfirm(null);
      return dropFromList(item.id);
    },
    onSuccess: () => toast.add({ title: m.trash_toast_deleted() }),
    onError: (error, _item, context) => {
      rollback(context);
      toast.add({ title: m.trash_toast_not_deleted(), description: errorMessage(error), type: "error" });
    },
    onSettled: refresh,
  });

  return (
    <>
      <TopBar crumbs={[{ label: m.nav_trash() }]} />
      <div className="mx-auto w-full max-w-3xl px-5 pt-12 pb-20 md:px-10 md:pt-16">
        <h1 className="font-display text-3xl text-fg md:text-4xl">{m.nav_trash()}</h1>
        {items.length ? (
          <>
            <ul className="mt-10 divide-y divide-line border-y border-line">
              {items.map((p) => {
                const deletedAt = p.deletedAt;
                // Where the page lived: its space, or the private place it came from.
                const place = (children: ReactNode) =>
                  p.isPrivate ? (
                    <Link to={p.isMemory ? "/memory" : "/notes"} className="hover:text-fg">
                      {children}
                    </Link>
                  ) : (
                    <Link
                      to="/spaces/$spaceSlug"
                      params={{ spaceSlug: p.spaceSlug }}
                      className="hover:text-fg"
                    >
                      {children}
                    </Link>
                  );
                return (
                  <li key={p.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-3">
                    <span className="flex min-w-0 flex-1 items-center gap-3">
                      <PageTile page={p} size={22} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-fg">
                          {p.title || m.common_untitled()}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {deletedAt ? (
                            <ParaglideMessage
                              message={m.trash_item_deleted}
                              inputs={{ place: placeName(p) }}
                              markup={{
                                link: ({ children }) => place(children),
                                time: () => <TimeAgo date={deletedAt} />,
                              }}
                            />
                          ) : (
                            place(placeName(p))
                          )}
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 gap-2 pl-[34px] sm:pl-0">
                      <Button size="sm" onClick={() => restore.mutate(p)}>
                        <ArrowCounterClockwise size={14} />
                        {m.trash_restore()}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirm(p)}>
                        {m.trash_delete_permanently()}
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <EmptyState title={m.trash_empty()} />
        )}
      </div>
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={m.trash_delete_title()}
        description={m.trash_delete_description({ title: confirm?.title || m.common_untitled() })}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {m.common_cancel()}
            </Button>
            <Button variant="danger" onClick={() => confirm && destroy.mutate(confirm)}>
              {m.trash_delete_permanently()}
            </Button>
          </>
        }
      />
    </>
  );
}
