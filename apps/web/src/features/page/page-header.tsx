import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Badge } from "@octavo/ui/badge";
import { LockSimple } from "@phosphor-icons/react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { dateTimeFormat, timeAgo } from "#/lib/format.ts";
import { IconPicker } from "./icon-picker.tsx";

type Author = { name: string; image: string | null } | null;

export type PageHeaderProps = {
  editing: boolean;
  title: string;
  icon: string | null;
  status: "draft" | "published";
  isPrivate: boolean;
  /** Extra marks for the meta line. */
  meta?: ReactNode;
  author: Author;
  updatedAt: Date;
  /** Put the cursor in the title (a page nobody has written yet). */
  autoFocusTitle?: boolean;
  onTitleChange: (title: string) => void;
  onIconChange: (icon: string | null) => void;
  /** Enter or arrow-down in the title moves into the body. */
  onEnterBody: () => void;
};

function TitleField({
  value,
  onChange,
  onEnterBody,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onEnterBody: () => void;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      maxLength={200}
      aria-label={m.page_title_aria()}
      placeholder={m.page_title_placeholder()}
      // oxlint-disable-next-line jsx-a11y/no-autofocus -- a new page has nothing else to do but name it
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={(e) => {
        const atEnd = e.currentTarget.selectionStart === e.currentTarget.value.length;
        if (e.key === "Enter" || (e.key === "ArrowDown" && atEnd)) {
          e.preventDefault();
          onEnterBody();
        }
      }}
      className="block w-full resize-none overflow-hidden bg-transparent font-display text-3xl leading-[1.08] text-fg outline-none placeholder:text-subtle"
    />
  );
}

/** Icon, display-serif title and a quiet meta line; editable in place when `editing`. */
export function PageHeader(props: PageHeaderProps) {
  const { editing, title, icon, author } = props;
  return (
    <header className="mb-10">
      {editing ? (
        <div className="mb-3 flex min-h-8 items-end">
          <IconPicker icon={icon} onChange={props.onIconChange} />
        </div>
      ) : icon ? (
        <div className="mb-3 text-5xl leading-none" aria-hidden>
          {icon}
        </div>
      ) : null}
      {editing ? (
        <TitleField
          value={title}
          onChange={props.onTitleChange}
          onEnterBody={props.onEnterBody}
          autoFocus={props.autoFocusTitle}
        />
      ) : (
        <h1 className="font-display text-3xl leading-[1.08] text-fg">{title || m.common_untitled()}</h1>
      )}
      <p className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted print:hidden">
        {author ? (
          // Avatar, name and the words around them are separate items of the flex row, in the order
          // the sentence has in the reader's language.
          <ParaglideMessage
            message={m.page_meta_updated_by}
            inputs={{ name: author.name, when: timeAgo(props.updatedAt) }}
            markup={{
              author: ({ children }) => (
                <>
                  <Avatar name={author.name} src={author.image} size={20} />
                  <span className="text-fg">{children}</span>
                </>
              ),
            }}
          />
        ) : (
          <span>{m.page_meta_updated({ when: timeAgo(props.updatedAt) })}</span>
        )}
        {props.status === "draft" ? <Badge>{m.page_badge_draft()}</Badge> : null}
        {props.isPrivate ? (
          <Badge className="gap-1">
            <LockSimple size={12} /> {m.page_badge_private_space()}
          </Badge>
        ) : null}
        {props.meta}
      </p>
      {/* On paper: the day, not "two hours ago". */}
      <p className="mt-3 hidden text-sm text-muted print:block" suppressHydrationWarning>
        {m.export_doc_updated({ date: dateTimeFormat({ dateStyle: "long" }).format(props.updatedAt) })}
      </p>
    </header>
  );
}
