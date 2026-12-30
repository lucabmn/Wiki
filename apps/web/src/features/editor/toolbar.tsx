import { highlightColor, textColor } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import {
  ArrowArcLeft,
  ArrowArcRight,
  CalendarBlank,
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
  UserPlus,
} from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useEditorState } from "@tiptap/react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import {
  CALLOUTS,
  CODE_BLOCK,
  DATE,
  DIVIDER,
  FILE,
  HEADINGS,
  IMAGE,
  PAGE_LINK,
  PERSON,
  QUOTE,
  SECTION,
  TABLE,
  TASK,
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
  { value: "left", label: m.editor_align_left, icon: TextAlignLeft, shortcut: "Mod-Shift-l" },
  { value: "center", label: m.editor_align_center, icon: TextAlignCenter, shortcut: "Mod-Shift-e" },
  { value: "right", label: m.editor_align_right, icon: TextAlignRight, shortcut: "Mod-Shift-r" },
  { value: "justify", label: m.editor_align_justify, icon: TextAlignJustify, shortcut: "Mod-Shift-j" },
] as const;

const MARKS = [
  { name: "bold", label: m.editor_mark_bold, icon: TextB, shortcut: "Mod-b" },
  { name: "italic", label: m.editor_mark_italic, icon: TextItalic, shortcut: "Mod-i" },
  { name: "underline", label: m.editor_mark_underline, icon: TextUnderline, shortcut: "Mod-u" },
  { name: "strike", label: m.editor_mark_strike, icon: TextStrikethrough, shortcut: "Mod-Shift-s" },
] as const;

const LISTS = [
  { action: "bulletList", label: m.editor_block_bullets, icon: ListBullets, shortcut: "Mod-Shift-8" },
  { action: "orderedList", label: m.editor_block_numbers, icon: ListNumbers, shortcut: "Mod-Shift-7" },
  { action: "taskList", label: m.editor_block_checklist, icon: ListChecks, shortcut: "Mod-Shift-9" },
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
        // An id, not a label: the label is looked up while rendering.
        style: STYLES.find((s) => s.isActive?.(e))?.id ?? (e.isActive("codeBlock") ? "code" : TEXT.id),
        canStyle: !e.isActive("table") || e.isActive("paragraph") || e.isActive("heading"),
        marks: Object.fromEntries(MARKS.map((mark) => [mark.name, e.isActive(mark.name)])) as Record<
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
  const styleLabel = STYLES.find((style) => style.id === s.style)?.label() ?? m.editor_toolbar_style_code();
  const styleItems = STYLES.map((style) => (
    <EditorMenuItem
      key={style.id}
      icon={<style.icon size={16} />}
      checked={s.style === style.id}
      onClick={() => style.run(editor, ctx)}
    >
      <span className={cx("style-preview", `style-${style.id}`)}>{style.label()}</span>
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
      {a.label()}
    </EditorMenuItem>
  ));
  const insertItems = (
    <>
      <EditorMenuItem
        icon={<TASK.icon size={16} />}
        disabled={s.inCode}
        onClick={() => TASK.run(editor, ctx)}
      >
        {TASK.label()}
      </EditorMenuItem>
      <EditorMenuSeparator />
      {CALLOUTS.map((c) => (
        <EditorMenuItem key={c.id} icon={<c.icon size={16} />} onClick={() => c.run(editor, ctx)}>
          {c.label()}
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
          {a.label()}
        </EditorMenuItem>
      ))}
      <EditorMenuItem
        icon={<Smiley size={16} />}
        disabled={s.inCode}
        onClick={() => requestEditorUi("emoji")}
      >
        {m.editor_emoji()}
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
            label={m.editor_toolbar_undo()}
            shortcut="Mod-z"
            disabled={!s.undo}
            icon={<ArrowArcLeft size={18} />}
            onClick={run(() => editor.chain().focus().undo().run())}
          />
          <ToolButton
            label={m.editor_toolbar_redo()}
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
              label={m.editor_toolbar_style()}
              aria-label={m.editor_toolbar_style_current({ style: styleLabel })}
              disabled={!s.canStyle}
              text={<span className="w-[5.5rem] truncate text-left">{styleLabel}</span>}
              caret
            />
          }
        >
          {styleItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label={m.editor_toolbar_style()}>{styleItems}</EditorSubmenu>,
    },
    {
      key: "marks",
      bar: (
        <>
          {MARKS.map((mark) => (
            <ToolButton
              key={mark.name}
              label={mark.label()}
              shortcut={mark.shortcut}
              active={s.marks[mark.name]}
              disabled={!s.canMark}
              icon={<mark.icon size={18} weight={mark.name === "bold" ? "bold" : "regular"} />}
              onClick={() => editor.chain().focus().toggleMark(mark.name).run()}
            />
          ))}
          <ToolButton
            label={m.editor_mark_highlight()}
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
          {MARKS.map((mark) => (
            <EditorMenuItem
              key={mark.name}
              icon={<mark.icon size={16} />}
              shortcut={mark.shortcut}
              checked={s.marks[mark.name]}
              disabled={!s.canMark}
              onClick={() => editor.chain().focus().toggleMark(mark.name).run()}
            >
              {mark.label()}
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
              label={l.label()}
              shortcut={l.shortcut}
              active={s.lists[l.action]}
              disabled={s.inCode}
              icon={<l.icon size={18} />}
              onClick={() => toggleList(editor, l.action)}
            />
          ))}
          <ToolButton
            label={m.editor_toolbar_outdent()}
            shortcut="Shift-Tab"
            disabled={!s.outdent}
            icon={<TextOutdent size={18} />}
            onClick={() => editor.chain().focus().liftListItem(listItemType(editor)).run()}
          />
          <ToolButton
            label={m.editor_toolbar_indent()}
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
              {l.label()}
            </EditorMenuItem>
          ))}
          <EditorMenuItem
            icon={<TextOutdent size={16} />}
            disabled={!s.outdent}
            onClick={() => editor.chain().focus().liftListItem(listItemType(editor)).run()}
          >
            {m.editor_toolbar_outdent()}
          </EditorMenuItem>
          <EditorMenuItem
            icon={<TextIndent size={16} />}
            disabled={!s.indent}
            onClick={() => editor.chain().focus().sinkListItem(listItemType(editor)).run()}
          >
            {m.editor_toolbar_indent()}
          </EditorMenuItem>
        </>
      ),
    },
    {
      key: "people",
      bar: (
        <>
          <ToolButton
            label={s.lists.taskList ? m.tasks_assign() : PERSON.label()}
            disabled={s.inCode}
            icon={<UserPlus size={18} />}
            onClick={() => PERSON.run(editor, ctx)}
          />
          <ToolButton
            label={s.lists.taskList ? m.tasks_set_due() : DATE.label()}
            disabled={s.inCode}
            icon={<CalendarBlank size={18} />}
            onClick={() => DATE.run(editor, ctx)}
          />
        </>
      ),
      menu: (
        <>
          {[PERSON, DATE].map((a) => (
            <EditorMenuItem
              key={a.id}
              icon={<a.icon size={16} />}
              disabled={s.inCode}
              onClick={() => a.run(editor, ctx)}
            >
              {a.label()}
            </EditorMenuItem>
          ))}
        </>
      ),
    },
    {
      key: "align",
      bar: (
        <EditorMenu
          trigger={
            <ToolButton
              label={m.editor_toolbar_alignment()}
              disabled={!s.canAlign}
              icon={<AlignIcon size={18} />}
              caret
            />
          }
          className="min-w-44"
        >
          {alignItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label={m.editor_toolbar_alignment()}>{alignItems}</EditorSubmenu>,
    },
    {
      key: "media",
      bar: (
        <>
          <ToolButton
            label={m.editor_link()}
            shortcut="Mod-k"
            disabled={s.inCode}
            icon={<LinkSimple size={18} />}
            onClick={() => requestEditorUi("link")}
          />
          <ToolButton
            label={IMAGE.label()}
            disabled={s.inCode}
            icon={<Image size={18} />}
            onClick={() => IMAGE.run(editor, ctx)}
          />
          <ToolButton
            label={FILE.label()}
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
            {m.editor_link()}
          </EditorMenuItem>
          {[IMAGE, FILE, TABLE].map((a) => (
            <EditorMenuItem
              key={a.id}
              icon={<a.icon size={16} />}
              disabled={s.inCode}
              onClick={() => a.run(editor, ctx)}
            >
              {a.label()}
            </EditorMenuItem>
          ))}
        </>
      ),
    },
    {
      key: "insert",
      bar: (
        <EditorMenu
          trigger={
            <ToolButton
              label={m.editor_toolbar_insert()}
              icon={<Plus size={16} />}
              text={m.editor_toolbar_insert()}
              caret
            />
          }
        >
          {insertItems}
        </EditorMenu>
      ),
      menu: <EditorSubmenu label={m.editor_toolbar_insert()}>{insertItems}</EditorSubmenu>,
    },
    {
      key: "clear",
      bar: (
        <ToolButton
          label={m.editor_toolbar_clear()}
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
          {m.editor_toolbar_clear()}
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
        <EditorMenu
          trigger={
            <ToolButton label={m.editor_toolbar_block()} icon={<DotsSixVertical size={18} weight="bold" />} />
          }
        >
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
      aria-label={m.editor_toolbar_aria()}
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
            trigger={
              <ToolButton label={m.editor_toolbar_more()} icon={<DotsThree size={18} weight="bold" />} />
            }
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
            label={m.editor_shortcuts_title()}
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
