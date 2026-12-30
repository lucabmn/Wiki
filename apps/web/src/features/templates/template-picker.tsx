import type { AppOutputs } from "@octavo/api";
import type { TiptapNode } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Input } from "@octavo/ui/input";
import { Menu, MenuItem } from "@octavo/ui/menu";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { Check, DotsThree, FileText, MagnifyingGlass, PencilSimple, Trash, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ContentView } from "#/features/page/content-view.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { BUILTIN_TEMPLATES, type BuiltinTemplate } from "./builtin.ts";

type OwnTemplate = AppOutputs["templates"]["list"][number];
export type PickedTemplate =
  | { kind: "own"; id: string; name: string }
  | { kind: "builtin"; id: string; name: string; content: () => TiptapNode };

type Entry = PickedTemplate & { key: string; own?: OwnTemplate; builtin?: BuiltinTemplate };

const fold = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const isEmptyDoc = (doc: TiptapNode) =>
  !doc.content?.some((n) => n.type !== "paragraph" || Boolean(n.content?.length));

function Preview({ entry }: { entry: Entry }) {
  const own = entry.kind === "own";
  const { data, isError } = useQuery({
    ...orpc.templates.get.queryOptions({ input: { id: entry.id } }),
    enabled: own,
  });
  const content = entry.kind === "builtin" ? entry.content() : data?.content;
  return (
    <section
      aria-label={m.templates_preview_aria({ name: entry.name })}
      // Scrollable by keyboard; the content itself is only to look at.
      tabIndex={0}
      className="min-h-0 overflow-y-auto overscroll-contain rounded-lg border border-line bg-panel px-5 py-5 sm:px-7"
    >
      <h3 className="font-display text-xl text-fg">
        {entry.own?.icon ? <span aria-hidden>{entry.own.icon} </span> : null}
        {entry.name}
      </h3>
      <div inert className="mt-4 text-sm">
        {isError ? (
          <p className="text-muted">{m.templates_preview_failed()}</p>
        ) : !content ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        ) : isEmptyDoc(content) ? (
          <p className="text-muted">{m.templates_preview_empty()}</p>
        ) : (
          <ContentView doc={content} anchors={false} />
        )}
      </div>
    </section>
  );
}

function useTemplateChanges() {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: orpc.templates.key() });
  const onError = (error: unknown) =>
    toast.add({ title: m.templates_toast_not_changed(), description: errorMessage(error), type: "error" });
  const rename = useMutation({
    mutationFn: (input: { id: string; name: string }) => client.templates.rename(input),
    onSuccess: async () => {
      await refresh();
      toast.add({ title: m.templates_toast_renamed() });
    },
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => client.templates.delete({ id }),
    onSuccess: async () => {
      await refresh();
      toast.add({ title: m.templates_toast_deleted() });
    },
    onError,
  });
  return { rename, remove };
}

/** Focuses an element that replaced a menu, once the closed menu has given the focus back. */
function useLateFocus<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => ref.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [active]);
  return ref;
}

function RenameRow({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const ref = useLateFocus<HTMLInputElement>(true);
  const save = () => onDone(ref.current?.value.trim() ?? null);
  return (
    <li className="flex items-center gap-1 pr-1.5">
      <Input
        ref={ref}
        aria-label={m.templates_rename_aria({ name })}
        defaultValue={name}
        maxLength={80}
        onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") {
            // Escape ends the renaming, not the dialog.
            e.stopPropagation();
            onDone(null);
          }
        }}
        className="flex-1"
      />
      <IconButton label={m.common_save()} className="[@media(pointer:coarse)]:size-10" onClick={save}>
        <Check size={16} />
      </IconButton>
      <IconButton
        label={m.common_cancel()}
        className="[@media(pointer:coarse)]:size-10"
        onClick={() => onDone(null)}
      >
        <X size={16} />
      </IconButton>
    </li>
  );
}

function EntryRow({
  entry,
  selected,
  onSelect,
  onUse,
  changes,
}: {
  entry: Entry;
  selected: boolean;
  onSelect: () => void;
  onUse: () => void;
  changes: ReturnType<typeof useTemplateChanges>;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const [mode, setMode] = useState<"rename" | "delete" | null>(null);
  const cancelRef = useLateFocus<HTMLButtonElement>(mode === "delete");
  const BuiltinIcon = entry.builtin?.icon;
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  if (mode === "rename") {
    return (
      <RenameRow
        name={entry.name}
        onDone={(name) => {
          setMode(null);
          if (name && name !== entry.name) changes.rename.mutate({ id: entry.id, name });
        }}
      />
    );
  }
  if (mode === "delete") {
    return (
      <li className="flex flex-col gap-2 rounded-md bg-hover p-2.5">
        <p className="text-sm break-words text-fg">{m.templates_delete_confirm({ name: entry.name })}</p>
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant="danger"
            disabled={changes.remove.isPending}
            onClick={() => changes.remove.mutate(entry.id, { onError: () => setMode(null) })}
          >
            {m.templates_delete()}
          </Button>
          <Button ref={cancelRef} size="sm" variant="ghost" onClick={() => setMode(null)}>
            {m.common_cancel()}
          </Button>
        </div>
      </li>
    );
  }
  return (
    <li ref={ref} className="relative flex items-center">
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        onDoubleClick={onUse}
        className={cx(
          "flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors duration-(--dur-fast)",
          selected ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg",
          entry.own?.canManage && "pr-10",
        )}
      >
        <span aria-hidden className="flex w-5 shrink-0 justify-center">
          {BuiltinIcon ? <BuiltinIcon size={17} /> : entry.own?.icon || <FileText size={17} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{entry.name}</span>
          {entry.own?.space ? (
            <span className="block truncate text-xs text-subtle">{entry.own.space.name}</span>
          ) : null}
        </span>
      </button>
      {entry.own?.canManage ? (
        <Menu
          align="end"
          trigger={
            <IconButton
              label={m.templates_options({ name: entry.name })}
              size="sm"
              className="absolute right-1.5 [@media(pointer:coarse)]:size-10"
            >
              <DotsThree size={16} weight="bold" />
            </IconButton>
          }
        >
          <MenuItem icon={<PencilSimple size={16} />} onClick={() => setMode("rename")}>
            {m.templates_rename()}
          </MenuItem>
          <MenuItem danger icon={<Trash size={16} />} onClick={() => setMode("delete")}>
            {m.templates_delete()}
          </MenuItem>
        </Menu>
      ) : null}
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="px-2.5 pt-1 pb-1.5 text-xs font-medium text-subtle">
        {title}
      </h3>
      <ul className="flex flex-col gap-px">{children}</ul>
    </section>
  );
}

/**
 * Every template with a preview; the workspace's own can be renamed and deleted here. `spaceId` narrows them
 * to those offered in that space.
 */
export function TemplatePicker({
  spaceId,
  useLabel,
  busy,
  aside,
  onUse,
  onClose,
}: {
  spaceId?: string | undefined;
  useLabel: string;
  busy?: boolean;
  /** Left side of the footer. */
  aside?: ReactNode;
  onUse: (template: PickedTemplate) => void;
  onClose: () => void;
}) {
  const own = useQuery(orpc.templates.list.queryOptions({ input: spaceId ? { spaceId } : {} }));
  const changes = useTemplateChanges();
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const q = fold(query.trim());
  const matches = (entry: Entry) => !q || fold(entry.name).includes(q);
  const ours = (own.data ?? [])
    .map((t): Entry => ({ key: t.id, kind: "own", id: t.id, name: t.name, own: t }))
    .filter(matches);
  const builtin = BUILTIN_TEMPLATES.map((t): Entry => ({
    key: `builtin:${t.id}`,
    kind: "builtin",
    id: t.id,
    name: t.label(),
    content: t.content,
    builtin: t,
  })).filter(matches);
  const entries = [...ours, ...builtin];
  // While the own ones load nothing is chosen for the person that then jumps away.
  const selected = entries.find((e) => e.key === selectedKey) ?? (own.isPending ? undefined : entries[0]);
  const use = (entry: Entry | undefined) => {
    if (entry && !busy) onUse(entry);
  };

  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      use(selected);
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step || !entries.length) return;
    event.preventDefault();
    const at = selected ? entries.indexOf(selected) : -1;
    setSelectedKey(entries[(at + step + entries.length) % entries.length]?.key ?? null);
  };

  const rows = (list: Entry[]) =>
    list.map((entry) => (
      <EntryRow
        key={entry.key}
        entry={entry}
        selected={entry === selected}
        onSelect={() => setSelectedKey(entry.key)}
        onUse={() => use(entry)}
        changes={changes}
      />
    ));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={m.templates_title()}
      className="w-[min(58rem,calc(100vw-1.5rem))]"
    >
      <div className="grid h-[min(36rem,calc(100dvh-9rem))] grid-rows-[auto_minmax(0,2fr)_minmax(0,3fr)_auto] gap-3 md:grid-cols-[17rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)_auto] md:gap-x-5">
        <div className="relative">
          <MagnifyingGlass
            size={16}
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
          />
          <Input
            type="search"
            aria-label={m.templates_search()}
            placeholder={m.templates_search()}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedKey(null);
            }}
            onKeyDown={onSearchKey}
            className="pl-9 placeholder:text-subtle [@media(pointer:coarse)]:h-10"
          />
        </div>
        <div className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto overscroll-contain px-1 md:col-start-1">
          {own.isError ? (
            <p role="alert" className="px-2.5 text-sm text-muted">
              {m.templates_load_failed()}
            </p>
          ) : null}
          {ours.length ? <Group title={m.templates_group_own()}>{rows(ours)}</Group> : null}
          {builtin.length ? <Group title={m.templates_group_builtin()}>{rows(builtin)}</Group> : null}
          {entries.length ? null : (
            <p role="status" className="px-2.5 text-sm text-muted">
              {m.templates_none()}
            </p>
          )}
        </div>
        <div className="grid min-h-0 md:col-start-2 md:row-span-2 md:row-start-1">
          {selected ? <Preview key={selected.key} entry={selected} /> : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 md:col-span-2">
          {aside}
          <Button variant="primary" disabled={!selected || busy} onClick={() => use(selected)}>
            {useLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
