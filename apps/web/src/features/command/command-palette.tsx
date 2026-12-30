import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { CommandDialog as Dialog, CommandList as Autocomplete } from "@octavo/ui/command";
import { highlightRanges, queryTerms } from "@octavo/core/search/terms";
import { Kbd } from "@octavo/ui/kbd";
import { SpaceTile } from "@octavo/ui/space-tile";
import { toast } from "@octavo/ui/toast";
import {
  ArrowRight,
  Brain,
  CheckSquare,
  type Icon,
  LockKey,
  MagnifyingGlass,
  Monitor,
  Moon,
  NotePencil,
  PlugsConnected,
  Pulse,
  SpinnerGap,
  Sun,
} from "@phosphor-icons/react";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  createElement,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { PageTile, placeName } from "#/features/notes/marks.tsx";
import { newNoteKeys } from "#/features/notes/notes-actions.ts";
import { HighlightedText } from "#/features/search/highlighted-text.tsx";
import { SCOPE_OPTIONS } from "#/features/search/search-params.ts";
import { SETTINGS_GROUPS } from "#/features/settings/settings-nav.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { applyTheme, getTheme, type Theme } from "#/lib/theme.ts";

// Tiny external store so any component (sidebar trigger, shortcuts) can open the palette.
let open = false;
const listeners = new Set<() => void>();

function setOpen(next: boolean) {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const openCommandPalette = () => setOpen(true);
export const closeCommandPalette = () => setOpen(false);

export function useCommandPaletteOpen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => open,
    () => false,
  );
}

type PageRef = {
  id: string;
  title: string;
  icon: string | null;
  spaceName: string;
  spaceColor: Parameters<typeof SpaceTile>[0]["color"];
  spaceIcon: string;
  isPrivate: boolean;
  isMemory: boolean;
};

type Scope = (typeof SCOPE_OPTIONS)[number]["value"];

type Item =
  | { kind: "page"; key: string; label: string; page: PageRef }
  | { kind: "search"; key: string; label: string; query: string }
  | {
      kind: "action";
      key: string;
      label: string;
      hint: string;
      icon: Icon;
      keywords: string;
      run: () => void | Promise<void>;
    };

type Group = { value: string; label: string; items: Item[] };

const SEARCH_LABEL: Record<Scope, (inputs: { query: string }) => string> = {
  all: m.command_search_all,
  wiki: m.command_search_wiki,
  private: m.command_search_private,
  memory: m.command_search_memory,
};

const THEME_ACTIONS: Record<Theme, { label: () => string; icon: Icon }> = {
  dark: { label: m.command_action_theme_dark, icon: Moon },
  light: { label: m.command_action_theme_light, icon: Sun },
  system: { label: m.command_action_theme_system, icon: Monitor },
};

const kbd = ({ children }: { children?: ReactNode }) => <Kbd>{children}</Kbd>;

/** Typing fires one request per pause, not per key; results are cached by query. */
function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value ? debounced : "";
}

const matches = (haystack: string, terms: string[]) => {
  const text = haystack.toLowerCase();
  return terms.every((t) => text.includes(t));
};

/** Mounted once in the app shell. Ctrl/⌘ K anywhere toggles it. */
const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest("[role=dialog],[role=menu],[role=listbox]") !== null);

export function CommandPalette() {
  const isOpen = useCommandPaletteOpen();
  const navigate = useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<Scope>("all");
  const navigated = useRef(false);
  const trimmed = query.trim();
  const debounced = useDebounced(trimmed, 70);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // "/" needs Shift on German keyboards.
      if (event.defaultPrevented || event.altKey || (event.shiftKey && event.key !== "/")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen(!open);
      } else if (event.key === "/" && !event.ctrlKey && !event.metaKey && !isTyping(event.target)) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const recent = useQuery({ ...orpc.me.recent.queryOptions({ input: { limit: 6 } }), enabled: isOpen });
  const spaces = useQuery({ ...orpc.space.list.queryOptions(), enabled: isOpen });
  const workspace = useQuery({ ...orpc.workspace.get.queryOptions(), enabled: isOpen });
  const suggest = useQuery({
    ...orpc.search.suggest.queryOptions({ input: { q: debounced, scope, limit: 7 } }),
    enabled: isOpen && debounced.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const go = (href: string) => {
    navigated.current = true;
    setOpen(false);
    void navigate({ href });
  };

  const groups = ((): Group[] => {
    const isAdmin = workspace.data?.role === "owner" || workspace.data?.role === "admin";
    const editable = (spaces.data ?? []).filter((s) => s.kind === "standard" && s.canEdit);
    const theme = typeof document === "undefined" ? "dark" : getTheme();
    const actions: Extract<Item, { kind: "action" }>[] = [
      {
        kind: "action",
        key: "new-note",
        label: m.notes_new(),
        hint: newNoteKeys(),
        icon: NotePencil,
        keywords: m.command_keywords_new_note(),
        run: async () => {
          try {
            const created = await client.notes.create({ title: "" });
            void queryClient.invalidateQueries({ queryKey: orpc.page.tree.key() });
            go(`/pages/${created.id}?edit=1`);
          } catch (error) {
            toast.add({
              title: m.command_toast_note_not_created(),
              description: errorMessage(error),
              type: "error",
            });
          }
        },
      },
      {
        kind: "action",
        key: "go-tasks",
        label: m.tasks_title(),
        hint: m.command_hint_go_to(),
        icon: CheckSquare,
        keywords: "todo tasks aufgaben",
        run: () => go("/tasks"),
      },
      {
        kind: "action",
        key: "go-activity",
        label: m.nav_activity(),
        hint: m.command_hint_go_to(),
        icon: Pulse,
        keywords: "changes änderungen",
        run: () => go("/activity"),
      },
      {
        kind: "action",
        key: "go-notes",
        label: m.nav_notes(),
        hint: m.command_hint_go_to(),
        icon: LockKey,
        keywords: m.command_keywords_notes(),
        run: () => go("/notes"),
      },
      {
        kind: "action",
        key: "go-ai",
        label: m.nav_ai(),
        hint: m.command_hint_go_to(),
        icon: PlugsConnected,
        keywords: "mcp skills chatgpt claude copilot ki ai",
        run: () => go("/ai"),
      },
      {
        kind: "action",
        key: "go-memory",
        label: m.nav_memory(),
        hint: m.command_hint_go_to(),
        icon: Brain,
        keywords: m.command_keywords_memory(),
        run: () => go("/memory"),
      },
      ...editable.map((s) => ({
        kind: "action" as const,
        key: `new-${s.id}`,
        label: m.command_action_new_page({ space: s.name }),
        hint: m.command_hint_create(),
        icon: NotePencil,
        keywords: m.command_keywords_new_page(),
        run: async () => {
          try {
            const created = await client.page.create({ spaceId: s.id });
            go(`/pages/${created.id}?edit=1`);
          } catch (error) {
            toast.add({
              title: m.command_toast_page_not_created(),
              description: errorMessage(error),
              type: "error",
            });
          }
        },
      })),
      ...SETTINGS_GROUPS.flatMap((g) => g.items)
        .filter((i) => isAdmin || !i.adminOnly)
        .map((i) => ({
          kind: "action" as const,
          key: `settings-${i.to}`,
          label: i.label(),
          hint: m.nav_settings(),
          icon: i.icon,
          keywords: m.command_keywords_settings(),
          run: () => go(i.to),
        })),
      ...(Object.keys(THEME_ACTIONS) as Theme[])
        .filter((t) => t !== theme)
        .map((t) => ({
          kind: "action" as const,
          key: `theme-${t}`,
          label: THEME_ACTIONS[t].label(),
          hint: m.command_hint_theme(),
          icon: THEME_ACTIONS[t].icon,
          keywords: m.command_keywords_theme(),
          run: () => {
            applyTheme(t);
            setOpen(false);
          },
        })),
    ];

    if (!trimmed) {
      const recentItems: Item[] = (recent.data ?? []).map((p) => ({
        kind: "page",
        key: `page-${p.id}`,
        label: p.title || m.common_untitled(),
        page: p,
      }));
      // With nothing typed: where you were, then the quick actions (settings appear once you type).
      return [
        { value: "recent", label: m.command_group_recent(), items: recentItems },
        {
          value: "actions",
          label: m.command_group_actions(),
          // oxlint-disable-next-line react/refs -- actions only run from event handlers, never during render
          items: actions.filter((a) => !a.key.startsWith("settings-") && !a.key.startsWith("go-")),
        },
      ].filter((g) => g.items.length);
    }

    const terms = trimmed.toLowerCase().split(/\s+/);
    const pages: Item[] = (suggest.data ?? []).map((p) => ({
      kind: "page",
      key: `page-${p.id}`,
      label: p.title || m.common_untitled(),
      page: p,
    }));
    // oxlint-disable-next-line react/refs -- actions only run from event handlers, never during render
    const matched = actions.filter((a) => matches(`${a.label} ${a.hint} ${a.keywords}`, terms)).slice(0, 6);
    const groups: Group[] = [
      { value: "pages", label: m.command_group_pages(), items: pages },
      {
        value: "search",
        label: m.nav_search(),
        items: [
          { kind: "search", key: "search", label: SEARCH_LABEL[scope]({ query: trimmed }), query: trimmed },
        ],
      },
      { value: "actions", label: m.command_group_actions(), items: matched },
    ];
    // Typing an action's name ("new note") means that action: it goes first so Enter runs it.
    const named = matched.some((a) => a.label.toLowerCase().startsWith(trimmed.toLowerCase()));
    if (named) groups.unshift(...groups.splice(2, 1));
    return groups.filter((g) => g.items.length);
  })();

  const activate = (item: Item) => {
    if (item.kind === "page") go(`/pages/${item.page.id}`);
    else if (item.kind === "search")
      go(`/search?q=${encodeURIComponent(item.query)}${scope === "all" ? "" : `&scope=${scope}`}`);
    else void item.run();
  };

  // Highlighting a page (arrow keys or hover) loads it, so Enter feels instant.
  const prefetch = (item: Item | undefined) => {
    if (item?.kind === "page") {
      void router
        .preloadRoute({ to: "/pages/$pageId", params: { pageId: item.page.id } })
        .catch(() => undefined);
    }
  };

  const terms = useMemo(() => queryTerms(trimmed), [trimmed]);

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(next) => setOpen(next)}
      onOpenChangeComplete={(next) => {
        if (!next) {
          setQuery("");
          setScope("all");
          navigated.current = false;
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-overlay transition-opacity duration-(--dur-fast) ease-out data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <Dialog.Viewport className="fixed inset-0 z-50 flex items-start justify-center overflow-hidden px-2 pt-2 sm:pt-[12vh]">
          <Dialog.Popup
            aria-label={m.command_palette_aria()}
            finalFocus={() => !navigated.current}
            className="pop-motion flex max-h-[min(34rem,calc(100dvh-1rem))] w-full max-w-[40rem] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-pop outline-none [--transform-origin:top_center] [overscroll-behavior:contain]"
          >
            <Autocomplete.Root
              open
              inline
              items={groups}
              filter={null}
              value={query}
              onValueChange={(value, details) => {
                if (details.reason !== "item-press") setQuery(value);
              }}
              itemToStringValue={(item: Item) => item.label}
              autoHighlight="always"
              keepHighlight
              onItemHighlighted={(item: Item | undefined) => prefetch(item)}
            >
              <div className="flex items-center gap-3 border-b border-line px-4">
                <MagnifyingGlass size={18} aria-hidden className="shrink-0 text-subtle" />
                <Autocomplete.Input
                  aria-label={m.command_input_aria()}
                  aria-describedby="command-palette-keys"
                  placeholder={m.command_input_placeholder()}
                  className="h-13 min-w-0 flex-1 bg-transparent text-md text-fg outline-none placeholder:text-subtle"
                />
                {suggest.isFetching ? (
                  <SpinnerGap
                    size={16}
                    aria-hidden
                    className="shrink-0 animate-spin text-subtle motion-reduce:animate-none"
                  />
                ) : null}
                <Dialog.Close className="sr-only">{m.command_close()}</Dialog.Close>
              </div>
              {trimmed ? (
                <div
                  role="group"
                  aria-label={m.command_scope_aria()}
                  className="flex gap-1 overflow-x-auto border-b border-line px-3 py-2"
                >
                  {SCOPE_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      aria-pressed={scope === o.value}
                      // Keep the caret in the field: typing continues after choosing a scope.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setScope(o.value)}
                      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-sm px-2 text-xs font-medium transition-colors duration-(--dur-fast) ${
                        scope === o.value ? "bg-active text-fg" : "text-muted hover:bg-hover hover:text-fg"
                      }`}
                    >
                      {o.value === "private" ? (
                        <LockKey size={12} weight="bold" className="text-[var(--space-plum)]" />
                      ) : o.value === "memory" ? (
                        <Brain size={12} weight="bold" className="text-[var(--space-plum)]" />
                      ) : null}
                      {o.label()}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-2 [scroll-padding-block:0.5rem]">
                <Autocomplete.Empty>
                  <p className="px-4 py-6 text-sm text-muted">
                    {recent.isPending ? m.common_loading() : m.command_empty()}
                  </p>
                </Autocomplete.Empty>
                <Autocomplete.List>
                  {(group: Group) => (
                    <Autocomplete.Group key={group.value} items={group.items} className="not-last:mb-2">
                      <Autocomplete.GroupLabel className="px-4 pt-1 pb-1.5 text-xs font-medium text-subtle">
                        {group.label}
                      </Autocomplete.GroupLabel>
                      <Autocomplete.Collection>
                        {(item: Item) => (
                          <Autocomplete.Item
                            key={item.key}
                            value={item}
                            onClick={() => activate(item)}
                            className="mx-2 flex h-10 cursor-default items-center gap-3 rounded-md px-2.5 text-sm text-fg outline-none select-none [scroll-margin-block:0.5rem] data-highlighted:bg-active"
                          >
                            <ItemBody item={item} terms={terms} />
                          </Autocomplete.Item>
                        )}
                      </Autocomplete.Collection>
                    </Autocomplete.Group>
                  )}
                </Autocomplete.List>
              </div>

              <div
                id="command-palette-keys"
                className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-xs text-muted max-sm:hidden"
              >
                <span className="flex items-center gap-1.5">
                  <ParaglideMessage message={m.command_keys_move} markup={{ kbd }} />
                </span>
                <span className="flex items-center gap-1.5">
                  <ParaglideMessage message={m.command_keys_open} markup={{ kbd }} />
                </span>
                <span className="flex items-center gap-1.5">
                  <ParaglideMessage message={m.command_keys_close} markup={{ kbd }} />
                </span>
              </div>
            </Autocomplete.Root>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ItemBody({ item, terms }: { item: Item; terms: string[] }) {
  if (item.kind === "page") {
    return (
      <>
        <PageTile page={item.page} size={20} />
        <span className="min-w-0 flex-1 truncate">
          {item.page.icon ? <span className="mr-1.5">{item.page.icon}</span> : null}
          <HighlightedText text={item.label} ranges={highlightRanges(item.label, terms)} />
        </span>
        <span className="max-w-[40%] shrink-0 truncate text-xs text-subtle">{placeName(item.page)}</span>
      </>
    );
  }
  if (item.kind === "search") {
    return (
      <>
        <span className="flex size-5 items-center justify-center text-muted">
          <MagnifyingGlass size={16} />
        </span>
        <span className="min-w-0 flex-1 truncate">{item.label}</span>
        <ArrowRight size={14} className="shrink-0 text-subtle" aria-hidden />
      </>
    );
  }
  return (
    <>
      <span className="flex size-5 items-center justify-center text-muted">
        {createElement(item.icon, { size: 16 })}
      </span>
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
      <span className="shrink-0 text-xs text-subtle">{item.hint}</span>
    </>
  );
}
