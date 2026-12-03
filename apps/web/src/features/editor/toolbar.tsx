import { highlightColor, textColor } from "@octavo/core/markdown";
import { cx } from "@octavo/ui/cx";
import {
  ArrowArcLeft,
  ArrowArcRight,
  DotsSixVertical,
  DotsThree,
  Eraser,
  FileArrowUp,
  HighlighterCircle,
  Image,
  Keyboard,
  LinkSimple,
  ListBullets,
  ListChecks,
  ListNumbers,
  Plus,
  Smiley,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  TextIndent,
  TextItalic,
  TextOutdent,
  TextStrikethrough,
  TextUnderline,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  CALLOUTS,
  CODE_BLOCK,
  DIVIDER,
  FILE,
  HEADINGS,
  IMAGE,
  PAGE_LINK,
  QUOTE,
  SECTION,
  TABLE,
  TEXT,
  type ActionContext,
} from "./actions.ts";
import { BlockMenuItems } from "./block-handle.tsx";
import { selectedBlock } from "./blocks.ts";
import { ColorPopover } from "./color-popover.tsx";
import { EditorMenu, EditorMenuItem, EditorMenuSeparator, EditorSubmenu } from "./menus.tsx";
import { fittingGroups } from "./overflow.ts";
import { TablePicker } from "./table-picker.tsx";
import { ToolButton, ToolDivider, useRovingFocus } from "./ui.tsx";
import { requestEditorUi } from "./ui-events.ts";

const STYLES = [TEXT, ...HEADINGS];

const ALIGNMENTS = [
  { value: "left", label: "Align left", icon: TextAlignLeft, shortcut: "Mod-Shift-l" },
  { value: "center", label: "Centre", icon: TextAlignCenter, shortcut: "Mod-Shift-e" },
  { value: "right", label: "Align right", icon: TextAlignRight, shortcut: "Mod-Shift-r" },
  { value: "justify", label: "Justify", icon: TextAlignJustify, shortcut: "Mod-Shift-j" },
] as const;

const MARKS = [
  { name: "bold", label: "Bold", icon: TextB, shortcut: "Mod-b" },
  { name: "italic", label: "Italic", icon: TextItalic, shortcut: "Mod-i" },
  { name: "underline", label: "Underline", icon: TextUnderline, shortcut: "Mod-u" },
  { name: "strike", label: "Strikethrough", icon: TextStrikethrough, shortcut: "Mod-Shift-s" },
] as const;

const LISTS = [
  { action: "bulletList", label: "Bulleted list", icon: ListBullets, shortcut: "Mod-Shift-8" },
  { action: "orderedList", label: "Numbered list", icon: ListNumbers, shortcut: "Mod-Shift-7" },
  { action: "taskList", label: "Checklist", icon: ListChecks, shortcut: "Mod-Shift-9" },
] as const;

const listItemType = (e: Editor) => (e.isActive("taskItem") ? "taskItem" : "listItem");

function toggleList(e: Editor, list: (typeof LISTS)[number]["action"]) {
  const chain = e.chain().focus();
  if (list === "bulletList") chain.toggleBulletList().run();
  else if (list === "orderedList") chain.toggleOrderedList().run();
  else chain.toggleTaskList().run();
}

/** Everything the toolbar shows, read from the editor once per transaction. */
function useToolbarState(editor: Editor) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const can = e.can();
      const align =
        (["center", "right", "justify"] as const).find((a) => e.isActive({ textAlign: a })) ?? "left";
      return {
        undo: can.undo(),
        redo: can.redo(),
        style: STYLES.find((s) => s.isActive?.(e))?.label ?? (e.isActive("codeBlock") ? "Code" : "Text"),
        canStyle: !e.isActive("table") || e.isActive("paragraph") || e.isActive("heading"),
        marks: Object.fromEntries(MARKS.map((m) => [m.name, e.isActive(m.name)])) as Record<
          (typeof MARKS)[number]["name"],
          boolean
        >,
        canMark: can.toggleBold(),
        highlight: e.isActive("highlight")
          ? (highlightColor(e.getAttributes("highlight").color) ?? "yellow")
          : null,
        color: textColor(e.getAttributes("textColor").color),
        lists: Object.fromEntries(LISTS.map((l) => [l.action, e.isActive(l.action)])) as Record<
          (typeof LISTS)[number]["action"],
          boolean
        >,
        indent: can.sinkListItem(listItemType(e)),
        outdent: can.liftListItem(listItemType(e)),
        align,
        canAlign: can.setTextAlign("center"),
        inCode: e.isActive("codeBlock"),
        canClear: can.unsetAllMarks() && (e.state.selection.empty ? e.state.storedMarks !== null : true),
      };
    },
  });
}

type ToolbarState = ReturnType<typeof useToolbarState>;

type Group = {
  key: string;
  /** The controls as shown in the bar. */
  bar: ReactNode;
  /** The same controls as menu items, for the "More" menu when the bar is too narrow. */
  menu: ReactNode;
};

function groups(editor: Editor, s: ToolbarState, ctx: ActionContext): Group[] {
  const run = (fn: () => void) => () => fn();
  const styleItems = STYLES.map((style) => (
    <EditorMenuItem
      key={style.id}
      icon={<style.icon size={16} />}
      checked={s.style === style.label}
      onClick={() => style.run(editor, ctx)}
    >
      <span className={cx("style-preview", `style-${style.id}`)}>{style.label}</span>
    </EditorMenuItem>
  ));
  const alignItems = ALIGNMENTS.map((a) => (
    <EditorMenuItem
      key={a.value}
      icon={<a.icon size={16} />}
      shortcut={a.shortcut}
      checked={s.align === a.value}
      disabled={!s.canAlign}
      onClick={() =>
        a.value === "left"
          ? editor.chain().focus().unsetTextAlign().run()
          : editor.chain().focus().setTextAlign(a.value).run()
      }
    >
      {a.label}
    </EditorMenuItem>
  ));
  const insertItems = (
    <>
      {CALLOUTS.map((c) => (
        <EditorMenuItem key={c.id} icon={<c.icon size={16} />} onClick={() => c.run(editor, ctx)}>
          {c.label}
        </EditorMenuItem>
      ))}
      <EditorMenuSeparator />
      {[QUOTE, DIVIDER, CODE_BLOCK, SECTION, PAGE_LINK].map((a) => (
        <EditorMenuItem
          key={a.id}
          icon={<a.icon size={16} />}
          disabled={s.inCode}
          onClick={() => a.run(editor, ctx)}
        >
          {a.label}
        </EditorMenuItem>
      ))}
      <EditorMenuItem
        icon={<Smiley size={16} />}
        disabled={s.inCode}
        onClick={() => requestEditorUi("emoji")}
      >
        Emoji
      </EditorMenuItem>
    </>
  );
  const AlignIcon = ALIGNMENTS.find((a) => a.value === s.align)?.icon ?? TextAlignLeft;

  return [
    {
      key: "history",
      bar: (
        <>
          <ToolButton
            label="Undo"
            shortcut="Mod-z"
            disabled={!s.undo}
            icon={<ArrowArcLeft size={18} />}
            onClick={run(() => editor.chain().focus().undo().run())}
          />
          <ToolButton
            label="Redo"
            shortcut="Mod-Shift-z"
            disabled={!s.redo}
            icon={<ArrowArcRight size={18} />}
            onClick={run(() => editor.chain().focus().redo().run())}
          />
        </>
      ),
      menu: null,
    },
    {
      key: "style",
      bar: (
        <EditorMenu
          trigger={
            <ToolButton
              label="Text style"
              aria-label={`Text style: ${s.style}`}
              disabled={!s.canStyle}
              text={<span className="w-[5.5rem] truncate text-left">{s.style}</span>}
              caret
            />
          }
        >
          {styleItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label="Text style">{styleItems}</EditorSubmenu>,
    },
    {
      key: "marks",
      bar: (
        <>
          {MARKS.map((m) => (
            <ToolButton
              key={m.name}
              label={m.label}
              shortcut={m.shortcut}
              active={s.marks[m.name]}
              disabled={!s.canMark}
              icon={<m.icon size={18} weight={m.name === "bold" ? "bold" : "regular"} />}
              onClick={() => editor.chain().focus().toggleMark(m.name).run()}
            />
          ))}
          <ToolButton
            label="Highlight"
            shortcut="Mod-Shift-h"
            active={Boolean(s.highlight)}
            disabled={!s.canMark}
            icon={
              <HighlighterCircle
                size={18}
                weight={s.highlight ? "fill" : "regular"}
                className={s.highlight ? "text-mark-strong" : undefined}
              />
            }
            onClick={() =>
              s.highlight
                ? editor.chain().focus().unsetHighlight().run()
                : editor.chain().focus().setHighlight().run()
            }
          />
          <ColorPopover editor={editor} textColor={s.color} highlight={s.highlight} disabled={!s.canMark} />
        </>
      ),
      menu: (
        <>
          {MARKS.map((m) => (
            <EditorMenuItem
              key={m.name}
              icon={<m.icon size={16} />}
              shortcut={m.shortcut}
              checked={s.marks[m.name]}
              disabled={!s.canMark}
              onClick={() => editor.chain().focus().toggleMark(m.name).run()}
            >
              {m.label}
            </EditorMenuItem>
          ))}
        </>
      ),
    },
    {
      key: "lists",
      bar: (
        <>
          {LISTS.map((l) => (
            <ToolButton
              key={l.action}
              label={l.label}
              shortcut={l.shortcut}
              active={s.lists[l.action]}
              disabled={s.inCode}
              icon={<l.icon size={18} />}
              onClick={() => toggleList(editor, l.action)}
            />
          ))}
          <ToolButton
            label="Decrease indent"
            shortcut="Shift-Tab"
            disabled={!s.outdent}
            icon={<TextOutdent size={18} />}
            onClick={() => editor.chain().focus().liftListItem(listItemType(editor)).run()}
          />
          <ToolButton
            label="Increase indent"
            shortcut="Tab"
            disabled={!s.indent}
            icon={<TextIndent size={18} />}
            onClick={() => editor.chain().focus().sinkListItem(listItemType(editor)).run()}
          />
        </>
      ),
      menu: (
        <>
          {LISTS.map((l) => (
            <EditorMenuItem
              key={l.action}
              icon={<l.icon size={16} />}
              checked={s.lists[l.action]}
              disabled={s.inCode}
              onClick={() => toggleList(editor, l.action)}
            >
              {l.label}
            </EditorMenuItem>
          ))}
          <EditorMenuItem
            icon={<TextOutdent size={16} />}
            disabled={!s.outdent}
            onClick={() => editor.chain().focus().liftListItem(listItemType(editor)).run()}
          >
            Decrease indent
          </EditorMenuItem>
          <EditorMenuItem
            icon={<TextIndent size={16} />}
            disabled={!s.indent}
            onClick={() => editor.chain().focus().sinkListItem(listItemType(editor)).run()}
          >
            Increase indent
          </EditorMenuItem>
        </>
      ),
    },
    {
      key: "align",
      bar: (
        <EditorMenu
          trigger={
            <ToolButton label="Alignment" disabled={!s.canAlign} icon={<AlignIcon size={18} />} caret />
          }
          className="min-w-44"
        >
          {alignItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label="Alignment">{alignItems}</EditorSubmenu>,
    },
    {
      key: "media",
      bar: (
        <>
          <ToolButton
            label="Link"
            shortcut="Mod-k"
            disabled={s.inCode}
            icon={<LinkSimple size={18} />}
            onClick={() => requestEditorUi("link")}
          />
          <ToolButton
            label="Image"
            disabled={s.inCode}
            icon={<Image size={18} />}
            onClick={() => IMAGE.run(editor, ctx)}
          />
          <ToolButton
            label="File"
            disabled={s.inCode}
            icon={<FileArrowUp size={18} />}
            onClick={() => FILE.run(editor, ctx)}
          />
          <TablePicker editor={editor} disabled={s.inCode} />
        </>
      ),
      menu: (
        <>
          <EditorMenuItem
            icon={<LinkSimple size={16} />}
            shortcut="Mod-k"
            disabled={s.inCode}
            onClick={() => requestEditorUi("link")}
          >
            Link
          </EditorMenuItem>
          {[IMAGE, FILE, TABLE].map((a) => (
            <EditorMenuItem
              key={a.id}
              icon={<a.icon size={16} />}
              disabled={s.inCode}
              onClick={() => a.run(editor, ctx)}
            >
              {a.label}
            </EditorMenuItem>
          ))}
        </>
      ),
    },
    {
      key: "insert",
      bar: (
        <EditorMenu trigger={<ToolButton label="Insert" icon={<Plus size={16} />} text="Insert" caret />}>
          {insertItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label="Insert">{insertItems}</EditorSubmenu>,
    },
    {
      key: "clear",
      bar: (
        <ToolButton
          label="Clear formatting"
          shortcut="Mod-\\"
          disabled={!s.canClear}
          icon={<Eraser size={18} />}
          onClick={() => editor.chain().focus().unsetAllMarks().unsetTextAlign().run()}
        />
      ),
      menu: (
        <EditorMenuItem
          icon={<Eraser size={16} />}
          disabled={!s.canClear}
          onClick={() => editor.chain().focus().unsetAllMarks().unsetTextAlign().run()}
        >
          Clear formatting
        </EditorMenuItem>
      ),
    },
  ];
}

/** The block menu for the cursor's block, worked out when the menu opens (phones have no handle). */
function CurrentBlockItems({ editor, pageId }: { editor: Editor; pageId: string }) {
  const target = selectedBlock(editor.state);
  return target ? <BlockMenuItems editor={editor} target={target} ctx={{ pageId }} /> : null;
}

/**
 * The formatting toolbar, visible the whole time a page is edited. In the "top" layout trailing groups
 * move into "More" when the bar is too narrow; the "bottom" layout (phones) scrolls sideways instead.
 */
export function EditorToolbar({
  editor,
  pageId,
  layout,
}: {
  editor: Editor;
  pageId: string;
  layout: "top" | "bottom";
}) {
  const state = useToolbarState(editor);
  const all = groups(editor, state, { pageId });
  if (layout === "bottom")
    all.splice(1, 0, {
      key: "block",
      bar: (
        <EditorMenu trigger={<ToolButton label="Block" icon={<DotsSixVertical size={18} weight="bold" />} />}>
          <CurrentBlockItems editor={editor} pageId={pageId} />
        </EditorMenu>
      ),
      menu: null,
    });
  const bar = useRef<HTMLDivElement>(null);
  const widths = useRef<number[] | null>(null);
  const [visible, setVisible] = useState(all.length);
  const onKeyDown = useRovingFocus(bar);
  const overflow = layout === "top";

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el || !overflow) return;
    const measure = () => {
      const groupEls = Array.from(el.querySelectorAll<HTMLElement>("[data-group]"));
      // Group widths are fixed; measure them once while every group is shown.
      if (!widths.current && groupEls.length === all.length)
        widths.current = groupEls.map((g) => g.getBoundingClientRect().width);
      if (!widths.current) return;
      const style = getComputedStyle(el);
      const available =
        el.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight) - 40;
      // Each group is followed by a 1px divider with gaps on both sides.
      setVisible(fittingGroups(widths.current, available, 44, 13));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [overflow, all.length]);

  const shown = overflow ? all.slice(0, visible) : all;
  const hidden = overflow ? all.slice(visible).filter((g) => g.menu) : [];

  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="Formatting"
      aria-orientation="horizontal"
      onKeyDown={onKeyDown}
      className={cx("editor-toolbar color-scope", layout === "bottom" ? "is-bottom" : "is-top")}
    >
      {shown.map((group, i) => (
        <div key={group.key} className="contents">
          {i > 0 ? <ToolDivider /> : null}
          <div data-group={group.key} className="tool-group">
            {group.bar}
          </div>
        </div>
      ))}
      {hidden.length ? (
        <>
          <ToolDivider />
          <EditorMenu
            align="end"
            trigger={<ToolButton label="More" icon={<DotsThree size={18} weight="bold" />} />}
          >
            {hidden.map((group, i) => (
              <div key={group.key} className="contents">
                {i > 0 ? <EditorMenuSeparator /> : null}
                {group.menu}
              </div>
            ))}
          </EditorMenu>
        </>
      ) : null}
      {overflow ? (
        <>
          <div className="tool-spacer" />
          <ToolButton
            label="Keyboard shortcuts"
            shortcut="Mod-/"
            icon={<Keyboard size={18} />}
            className="tool-help"
            onClick={() => requestEditorUi("shortcuts")}
          />
        </>
      ) : null}
    </div>
  );
}
