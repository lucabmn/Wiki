import {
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
  Warning,
  WarningOctagon,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import type { CalloutKind } from "./callout-kinds.ts";
import { pickFiles } from "./file-handling.ts";
import { requestEditorUi } from "./ui-events.ts";

export type ActionContext = { pageId: string };

export type BlockAction = {
  id: string;
  label: string;
  icon: Icon;
  /** Extra words the slash menu matches. */
  keywords: string;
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
    label: `Heading ${level}`,
    icon,
    keywords: `h${level} heading title`,
    turnInto: true,
    isActive: (e) => e.isActive("heading", { level }),
    run: (e) => {
      leaveLists(e);
      e.chain().focus().setHeading({ level }).run();
    },
  };
}

function callout(kind: CalloutKind, label: string, icon: Icon): BlockAction {
  return {
    id: `callout-${kind}`,
    label,
    icon,
    keywords: `callout ${kind} note alert box highlight`,
    turnInto: false,
    run: (e) => e.chain().focus().setCallout(kind).run(),
  };
}

export const TEXT: BlockAction = {
  id: "text",
  label: "Text",
  icon: TextT,
  keywords: "paragraph normal body",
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
  label: "Bulleted list",
  icon: ListBullets,
  keywords: "ul unordered bullet list",
  turnInto: true,
  isActive: (e) => e.isActive("bulletList"),
  run: (e) => e.chain().focus().toggleBulletList().run(),
};

export const NUMBERED_LIST: BlockAction = {
  id: "numbers",
  label: "Numbered list",
  icon: ListNumbers,
  keywords: "ol ordered numbered list steps",
  turnInto: true,
  isActive: (e) => e.isActive("orderedList"),
  run: (e) => e.chain().focus().toggleOrderedList().run(),
};

export const CHECKLIST: BlockAction = {
  id: "checklist",
  label: "Checklist",
  icon: CheckSquare,
  keywords: "todo task checkbox tick",
  turnInto: true,
  isActive: (e) => e.isActive("taskList"),
  run: (e) => e.chain().focus().toggleTaskList().run(),
};

export const QUOTE: BlockAction = {
  id: "quote",
  label: "Quote",
  icon: Quotes,
  keywords: "blockquote citation",
  turnInto: true,
  isActive: (e) => e.isActive("blockquote"),
  run: (e) => e.chain().focus().toggleBlockquote().run(),
};

export const CODE_BLOCK: BlockAction = {
  id: "code",
  label: "Code block",
  icon: Code,
  keywords: "code snippet pre fence",
  turnInto: true,
  isActive: (e) => e.isActive("codeBlock"),
  run: (e) => e.chain().focus().toggleCodeBlock().run(),
};

export const CALLOUTS = [
  callout("info", "Info box", Info),
  callout("tip", "Tip box", CheckCircle),
  callout("warning", "Warning box", Warning),
  callout("danger", "Danger box", WarningOctagon),
];

export const DIVIDER: BlockAction = {
  id: "divider",
  label: "Divider",
  icon: Minus,
  keywords: "hr rule separator line",
  turnInto: false,
  run: (e) => e.chain().focus().setHorizontalRule().run(),
};

export const TABLE: BlockAction = {
  id: "table",
  label: "Table",
  icon: Table,
  keywords: "table grid rows columns",
  turnInto: false,
  run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
};

export const IMAGE: BlockAction = {
  id: "image",
  label: "Image",
  icon: Image,
  keywords: "picture photo screenshot upload",
  turnInto: false,
  run: (e, ctx) => pickFiles(e, ctx.pageId, IMAGE_ACCEPT),
};

export const FILE: BlockAction = {
  id: "file",
  label: "File",
  icon: FileArrowUp,
  keywords: "attachment pdf upload document excel word zip",
  turnInto: false,
  run: (e, ctx) => pickFiles(e, ctx.pageId),
};

export const PAGE_LINK: BlockAction = {
  id: "page-link",
  label: "Link to a page",
  icon: LinkSimple,
  keywords: "link page mention reference",
  turnInto: false,
  run: () => requestEditorUi("link"),
};

export const SECTION: BlockAction = {
  id: "section",
  label: "Collapsible section",
  icon: CaretCircleRight,
  keywords: "details toggle collapse expand fold accordion",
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
  TABLE,
  IMAGE,
  FILE,
  PAGE_LINK,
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
      const label = action.label.toLowerCase();
      const words = `${action.keywords} ${action.id}`;
      const score = label.startsWith(q) ? 3 : label.includes(q) ? 2 : words.includes(q) ? 1 : 0;
      return { action, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((s) => s.action);
}
