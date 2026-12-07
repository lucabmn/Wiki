import { HIGHLIGHT_COLORS, type HighlightColor, TEXT_COLORS, type TextColor } from "@octavo/core/markdown";
import { m } from "@octavo/i18n/messages";
import { cx } from "@octavo/ui/cx";
import { Prohibit } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useRef, useState } from "react";
import { EditorPopover } from "./menus.tsx";
import { Hint, ToolButton } from "./ui.tsx";

const TEXT_NAMES: Record<TextColor, () => string> = {
  gray: m.editor_color_gray,
  red: m.editor_color_red,
  orange: m.editor_color_orange,
  green: m.editor_color_green,
  blue: m.editor_color_blue,
  purple: m.editor_color_purple,
};

const HIGHLIGHT_NAMES: Record<HighlightColor, () => string> = {
  yellow: m.editor_color_highlight_yellow,
  green: m.editor_color_highlight_green,
  blue: m.editor_color_highlight_blue,
  purple: m.editor_color_highlight_purple,
  red: m.editor_color_highlight_red,
  gray: m.editor_color_highlight_gray,
};

function Swatch({
  name,
  pressed,
  onPick,
  children,
  className,
}: {
  name: string;
  pressed: boolean;
  onPick: () => void;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <Hint label={name} side="top">
      <button
        type="button"
        aria-label={name}
        aria-pressed={pressed}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onPick}
        className={cx("color-swatch", pressed && "is-active", className)}
      >
        {children}
      </button>
    </Hint>
  );
}

/** Text colour and highlighter colour in one popover; colours are names the theme turns into shades. */
export function ColorPopover({
  editor,
  textColor,
  highlight,
  disabled,
}: {
  editor: Editor;
  textColor: string | null;
  /** null: no highlight; "yellow" is the default marker. */
  highlight: string | null;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const picked = useRef(false);
  const pick = (run: () => void) => {
    picked.current = true;
    editor.view.focus();
    run();
    setOpen(false);
  };
  return (
    <EditorPopover
      open={open}
      onOpenChange={setOpen}
      returnFocus={() => {
        const back = !picked.current;
        picked.current = false;
        return back;
      }}
      className="color-scope w-60 p-3"
      trigger={
        <ToolButton
          label={m.editor_color_button()}
          disabled={disabled}
          caret
          icon={
            <span className="color-indicator" data-color={textColor ?? undefined} aria-hidden>
              A
            </span>
          }
        />
      }
    >
      <p className="mb-2 text-xs text-subtle">{m.editor_color_text_heading()}</p>
      <div className="grid grid-cols-7 gap-1">
        <Swatch
          name={m.editor_color_default()}
          pressed={!textColor}
          onPick={() => pick(() => editor.chain().focus().unsetTextColor().run())}
          className="text-fg"
        >
          A
        </Swatch>
        {TEXT_COLORS.map((color) => (
          <Swatch
            key={color}
            name={TEXT_NAMES[color]()}
            pressed={textColor === color}
            onPick={() => pick(() => editor.chain().focus().setTextColor(color).run())}
          >
            <span data-color={color}>A</span>
          </Swatch>
        ))}
      </div>
      <p className="mt-3 mb-2 text-xs text-subtle">{m.editor_color_highlight_heading()}</p>
      <div className="grid grid-cols-7 gap-1">
        <Swatch
          name={m.editor_color_highlight_none()}
          pressed={!highlight}
          onPick={() => pick(() => editor.chain().focus().unsetHighlight().run())}
        >
          <Prohibit size={16} className="text-subtle" />
        </Swatch>
        {HIGHLIGHT_COLORS.map((color) => (
          <Swatch
            key={color}
            name={HIGHLIGHT_NAMES[color]()}
            pressed={highlight === color}
            onPick={() =>
              pick(() =>
                editor
                  .chain()
                  .focus()
                  .setMark("highlight", { color: color === "yellow" ? null : color })
                  .run(),
              )
            }
          >
            <mark className="highlight-chip" data-color={color === "yellow" ? undefined : color} />
          </Swatch>
        ))}
      </div>
    </EditorPopover>
  );
}
