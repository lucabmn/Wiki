import { m } from "@octavo/i18n/messages";
import {
  At,
  CalendarBlank,
  CaretCircleRight,
  CheckCircle,
  CheckSquare,
  Code,
  FileArrowUp,
  type Icon,
  Image,
  Info,
  LinkSimple,
  ListBullets,
  ListNumbers,
  Minus,
  Quotes,
  Table,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextT,
  UserPlus,
  Warning,
  WarningOctagon,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import type { CalloutKind } from "./callout-kinds.ts";
import { openChipPanel } from "./chip-panel-bus.ts";
import { pickFiles } from "./file-handling.ts";
import { requestEditorUi } from "./ui-events.ts";

export type ActionContext = { pageId: string };

export type BlockAction = {
  id: string;
  /** A message, called while rendering so it follows the reader's language. */
  label: () => string;
  icon: Icon;
  /** Extra words the slash menu matches, separated by spaces. */
  keywords: () => string;
  /** Changes the block the cursor is in (true) or adds something new (false). */
  turnInto: boolean;
  isActive?: (editor: Editor) => boolean;
  run: (editor: Editor, ctx: ActionContext) => void;
};

export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/avif,image/svg+xml";

const inList = (e: Editor) => e.isActive("listItem") || e.isActive("taskItem");

/** Lifts the cursor's block out of any lists, so it can become a heading or plain text. */
function leaveLists(e: Editor) {
  for (let guard = 0; guard < 8 && inList(e); guard++) {
    const lifted = e.isActive("taskItem")
      ? e.commands.liftListItem("taskItem")
      : e.commands.liftListItem("listItem");
    if (!lifted) break;
  }
}

const isPlainParagraph = (e: Editor) =>
  e.isActive("paragraph") && !inList(e) && !e.isActive("blockquote") && !e.isActive("callout");

function heading(level: 1 | 2 | 3, icon: Icon): BlockAction {
  return {
    id: `h${level}`,
    label: () => m.editor_block_heading({ level }),
    icon,
    keywords: () => `h${level} ${m.editor_block_heading_keywords()}`,
    turnInto: true,
    isActive: (e) => e.isActive("heading", { level }),
    run: (e) => {
      leaveLists(e);
      e.chain().focus().setHeading({ level }).run();
    },
  };
}

function callout(kind: CalloutKind, label: () => string, icon: Icon): BlockAction {
  return {
    id: `callout-${kind}`,
    label,
    icon,
    keywords: () => `${kind} ${m.editor_block_callout_keywords()}`,
    turnInto: false,
    run: (e) => e.chain().focus().setCallout(kind).run(),
  };
}

export const TEXT: BlockAction = {
  id: "text",
  label: m.editor_block_text,
  icon: TextT,
  keywords: m.editor_block_text_keywords,
  turnInto: true,
  isActive: isPlainParagraph,
  run: (e) => {
    leaveLists(e);
    if (e.isActive("codeBlock")) e.chain().focus().toggleCodeBlock().run();
    else e.chain().focus().setParagraph().run();
  },
};

export const HEADINGS = [heading(1, TextHOne), heading(2, TextHTwo), heading(3, TextHThree)];

export const BULLET_LIST: BlockAction = {
  id: "bullets",
  label: m.editor_block_bullets,
  icon: ListBullets,
  keywords: m.editor_block_bullets_keywords,
  turnInto: true,
  isActive: (e) => e.isActive("bulletList"),
  run: (e) => e.chain().focus().toggleBulletList().run(),
};

export const NUMBERED_LIST: BlockAction = {
  id: "numbers",
  label: m.editor_block_numbers,
  icon: ListNumbers,
  keywords: m.editor_block_numbers_keywords,
  turnInto: true,
  isActive: (e) => e.isActive("orderedList"),
  run: (e) => e.chain().focus().toggleOrderedList().run(),
};

export const CHECKLIST: BlockAction = {
  id: "checklist",
  label: m.editor_block_checklist,
  icon: CheckSquare,
  keywords: m.editor_block_checklist_keywords,
  turnInto: true,
  isActive: (e) => e.isActive("taskList"),
  run: (e) => e.chain().focus().toggleTaskList().run(),
};

/** A checklist item for someone: asks for the person right away, Escape leaves it open. */
export const TASK: BlockAction = {
  id: "task",
  label: m.tasks_task,
  icon: UserPlus,
  keywords: m.tasks_task_keywords,
  turnInto: false,
  run: (e) => {
    if (!e.isActive("taskItem")) {
      leaveLists(e);
      e.chain().focus().toggleTaskList().run();
    }
    openChipPanel({ kind: "person", target: { at: "cursor" } });
  },
};

export const PERSON: BlockAction = {
  id: "person",
  label: m.tasks_mention_person,
  icon: At,
  keywords: m.tasks_person_keywords,
  turnInto: false,
  run: () => openChipPanel({ kind: "person", target: { at: "cursor" } }),
};

export const DATE: BlockAction = {
  id: "date",
  label: m.tasks_date,
  icon: CalendarBlank,
  keywords: m.tasks_date_keywords,
  turnInto: false,
  run: () => openChipPanel({ kind: "date", target: { at: "cursor" } }),
};

export const QUOTE: BlockAction = {
  id: "quote",
  label: m.editor_block_quote,
  icon: Quotes,
  keywords: m.editor_block_quote_keywords,
  turnInto: true,
  isActive: (e) => e.isActive("blockquote"),
  run: (e) => e.chain().focus().toggleBlockquote().run(),
};

export const CODE_BLOCK: BlockAction = {
  id: "code",
  label: m.editor_block_code,
  icon: Code,
  keywords: m.editor_block_code_keywords,
  turnInto: true,
  isActive: (e) => e.isActive("codeBlock"),
  run: (e) => e.chain().focus().toggleCodeBlock().run(),
};

export const CALLOUTS = [
  callout("info", m.editor_block_callout_info, Info),
  callout("tip", m.editor_block_callout_tip, CheckCircle),
  callout("warning", m.editor_block_callout_warning, Warning),
  callout("danger", m.editor_block_callout_danger, WarningOctagon),
];

export const DIVIDER: BlockAction = {
  id: "divider",
  label: m.editor_block_divider,
  icon: Minus,
  keywords: m.editor_block_divider_keywords,
  turnInto: false,
  run: (e) => e.chain().focus().setHorizontalRule().run(),
};

export const TABLE: BlockAction = {
  id: "table",
  label: m.editor_block_table,
  icon: Table,
  keywords: m.editor_block_table_keywords,
  turnInto: false,
  run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
};

export const IMAGE: BlockAction = {
  id: "image",
  label: m.editor_block_image,
  icon: Image,
  keywords: m.editor_block_image_keywords,
  turnInto: false,
  run: (e, ctx) => pickFiles(e, ctx.pageId, IMAGE_ACCEPT),
};

export const FILE: BlockAction = {
  id: "file",
  label: m.editor_block_file,
  icon: FileArrowUp,
  keywords: m.editor_block_file_keywords,
  turnInto: false,
  run: (e, ctx) => pickFiles(e, ctx.pageId),
};

export const PAGE_LINK: BlockAction = {
  id: "page-link",
  label: m.editor_block_page_link,
  icon: LinkSimple,
  keywords: m.editor_block_page_link_keywords,
  turnInto: false,
  run: () => requestEditorUi("link"),
};

export const SECTION: BlockAction = {
  id: "section",
  label: m.editor_block_section,
  icon: CaretCircleRight,
  keywords: m.editor_block_section_keywords,
  turnInto: false,
  run: (e) => e.chain().focus().setDetails().run(),
};

/** What a block can become (style dropdown and the block menu's "Turn into"). */
export const TURN_INTO: BlockAction[] = [
  TEXT,
  ...HEADINGS,
  BULLET_LIST,
  NUMBERED_LIST,
  CHECKLIST,
  QUOTE,
  CODE_BLOCK,
];

/** Everything the slash menu and the plus button offer, in menu order. */
export const ALL_BLOCKS: BlockAction[] = [
  TEXT,
  ...HEADINGS,
  BULLET_LIST,
  NUMBERED_LIST,
  CHECKLIST,
  TASK,
  TABLE,
  IMAGE,
  FILE,
  PAGE_LINK,
  PERSON,
  DATE,
  ...CALLOUTS,
  QUOTE,
  DIVIDER,
  CODE_BLOCK,
  SECTION,
];

/** Slash menu ranking: title prefix, then title contains, then keywords. */
export function filterActions(all: BlockAction[], query: string): BlockAction[] {
  const q = query.trim().toLowerCase();
  if (!q) return all;
  return all
    .map((action) => {
      const label = action.label().toLowerCase();
      // Translated keywords may be capitalised (German nouns).
      const words = `${action.keywords()} ${action.id}`.toLowerCase();
      const score = label.startsWith(q) ? 3 : label.includes(q) ? 2 : words.includes(q) ? 1 : 0;
      return { action, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.action);
}
