import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { CalendarBlank } from "@phosphor-icons/react";
import { type Editor, Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { addDays, localDay, nextMonday, shortDay } from "#/features/tasks/days.ts";
import { type Person } from "#/features/tasks/person-picker.tsx";
import { client } from "#/lib/orpc.ts";
import { dateChip, insertChip, personChip } from "./chip.ts";
import { PageIcon } from "./link-picker.tsx";
import { pageHref } from "./links.ts";
import { findPages, type PageHit } from "./page-search.ts";
import { type ListItem, listRenderer } from "./suggestion-list.tsx";

type Hit =
  | { kind: "person"; person: Person }
  | { kind: "date"; day: string; label: string }
  | { kind: "page"; page: PageHit };

function findDays(query: string): Hit[] {
  const today = localDay();
  const q = query.trim().toLowerCase();
  return [
    { day: today, label: m.tasks_date_today() },
    { day: addDays(today, 1), label: m.tasks_date_tomorrow() },
    { day: nextMonday(today), label: m.tasks_date_next_week() },
  ]
    .filter(({ label }) => label.toLowerCase().startsWith(q))
    .map((day) => ({ kind: "date" as const, ...day }));
}

const orNone = <T,>(rows: Promise<T[]>): Promise<T[]> => rows.catch(() => []);

/** People first: they are what `@` means everywhere else. */
async function findAll(pageId: string, query: string): Promise<Hit[]> {
  const q = query.trim();
  const [people, pages] = await Promise.all([
    orNone(client.tasks.people({ pageId, q, limit: q ? 6 : 5 })),
    orNone(findPages(q)),
  ]);
  return [
    ...people.map((person) => ({ kind: "person" as const, person })),
    ...findDays(q),
    ...pages.map((page) => ({ kind: "page" as const, page })),
  ];
}

const findPageHits = async (query: string): Promise<Hit[]> =>
  (await orNone(findPages(query))).map((page) => ({ kind: "page", page }));

function toItem(hit: Hit): Omit<ListItem, "group"> {
  if (hit.kind === "person")
    return {
      id: `person-${hit.person.id}`,
      label: hit.person.name,
      icon: <Avatar name={hit.person.name} src={hit.person.image} size={20} />,
    };
  if (hit.kind === "date")
    return {
      id: `date-${hit.label}`,
      label: hit.label,
      icon: <CalendarBlank size={16} />,
      detail: shortDay(hit.day),
    };
  return {
    id: hit.page.id,
    label: hit.page.title,
    icon: <PageIcon icon={hit.page.icon} />,
    detail: hit.page.spaceName,
  };
}

const GROUP = { person: m.tasks_people, date: m.tasks_dates, page: m.tasks_pages } as const;

function mentionSuggestion(
  editor: Editor,
  options: {
    name: string;
    char: string;
    allowSpaces: boolean;
    grouped: boolean;
    label: () => string;
    empty: () => string;
    find: (query: string) => Promise<Hit[]>;
  },
) {
  const pluginKey = new PluginKey(options.name);
  return Suggestion<Hit>({
    editor,
    pluginKey,
    char: options.char,
    allowSpaces: options.allowSpaces,
    allow: ({ editor: e }) => !e.isActive("codeBlock") && !e.isActive("code"),
    items: ({ query }) => options.find(query),
    command: ({ editor: e, range, props: hit }) => {
      // A section title holds plain text only.
      const chips = !e.isActive("detailsSummary");
      if (hit.kind !== "page") {
        const chip = hit.kind === "person" ? personChip(hit.person) : dateChip(hit.day);
        if (chips) insertChip(e, range, chip);
        else e.chain().focus().insertContentAt(range, `${chip.label} `).run();
        return;
      }
      e.chain()
        .focus()
        .deleteRange(range)
        .insertContent([
          {
            type: "text",
            text: hit.page.title,
            marks: [{ type: "link", attrs: { href: pageHref(hit.page.id) } }],
          },
          { type: "text", text: " " },
        ])
        .run();
    },
    render: listRenderer<Hit>({
      pluginKey,
      label: options.label,
      empty: options.empty,
      toItem: (hit) => ({ ...toItem(hit), group: options.grouped ? GROUP[hit.kind]() : undefined }),
    }),
  });
}

/**
 * `@` names a person or a day, or links a page; `[[` followed by a title links pages only (stored as a link
 * to `/pages/<id>`).
 */
export const PageMention = Extension.create<{ pageId: string }>({
  name: "pageMention",
  addOptions() {
    return { pageId: "" };
  },
  addProseMirrorPlugins() {
    const { pageId } = this.options;
    return [
      mentionSuggestion(this.editor, {
        name: "pageMentionAt",
        char: "@",
        allowSpaces: false,
        grouped: true,
        label: m.tasks_mention_list,
        empty: m.tasks_mention_empty,
        find: (query) => findAll(pageId, query),
      }),
      mentionSuggestion(this.editor, {
        name: "pageMentionBrackets",
        char: "[[",
        allowSpaces: true,
        grouped: false,
        label: m.editor_block_page_link,
        empty: m.editor_link_no_page,
        find: findPageHits,
      }),
    ];
  },
});
