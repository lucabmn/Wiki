import { HIGHLIGHT_COLORS, TEXT_COLORS } from "@octavo/core/markdown";
import { cx } from "@octavo/ui/cx";
import { Prohibit } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { useRef, useState } from "react";
import { EditorPopover } from "./menus.tsx";
import { Hint, ToolButton } from "./ui.tsx";

const label = (color: string) => color[0]!.toUpperCase() + color.slice(1);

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
          label="Colour"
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
      <p className="mb-2 text-xs text-subtle">Text</p>
      <div className="grid grid-cols-7 gap-1">
        <Swatch
          name="Default colour"
          pressed={!textColor}
          onPick={() => pick(() => editor.chain().focus().unsetTextColor().run())}
          className="text-fg"
        >
          A
        </Swatch>
        {TEXT_COLORS.map((color) => (
          <Swatch
            key={color}
            name={label(color)}
            pressed={textColor === color}
            onPick={() => pick(() => editor.chain().focus().setTextColor(color).run())}
          >
            <span data-color={color}>A</span>
          </Swatch>
        ))}
      </div>
      <p className="mt-3 mb-2 text-xs text-subtle">Highlight</p>
      <div className="grid grid-cols-7 gap-1">
        <Swatch
          name="No highlight"
          pressed={!highlight}
          onPick={() => pick(() => editor.chain().focus().unsetHighlight().run())}
        >
          <Prohibit size={16} className="text-subtle" />
        </Swatch>
        {HIGHLIGHT_COLORS.map((color) => (
          <Swatch
            key={color}
            name={`${label(color)} highlight`}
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
