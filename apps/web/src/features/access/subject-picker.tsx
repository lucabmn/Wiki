import { Autocomplete } from "@base-ui/react/autocomplete";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { cx } from "@octavo/ui/cx";
import { inputClass } from "@octavo/ui/input";
import { UserPlus, UsersThree } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useMemo, useState } from "react";
import { orpc } from "#/lib/orpc.ts";
import { type Subject, subjectKey, workspaceMembersQuery } from "./subjects.ts";

/** A person's avatar, or a group tile. */
export function SubjectAvatar({ subject, size = 28 }: { subject: Subject; size?: number }) {
  if (subject.type === "user") return <Avatar name={subject.name} src={subject.image} size={size} />;
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center rounded-pill border border-line bg-mark-soft text-fg"
      style={{ width: size, height: size }}
    >
      <UsersThree size={Math.round(size * 0.55)} weight="bold" />
    </span>
  );
}

const secondary = (s: Subject) =>
  s.type === "group" ? m.access_members_count({ count: s.memberCount ?? 0 }) : (s.email ?? "");

/** Avatar, name and email (or member count) in one row. `trailing` holds the row's controls. */
export function SubjectLine({
  subject,
  note,
  trailing,
  size = 28,
}: {
  subject: Subject;
  /** Small text after the name, such as "(you)". */
  note?: ReactNode;
  trailing?: ReactNode;
  size?: number;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <SubjectAvatar subject={subject} size={size} />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 truncate text-sm text-fg">
          <span className="truncate">{subject.name}</span>
          {note ? <span className="shrink-0 text-xs text-muted">{note}</span> : null}
        </span>
        <span className="block truncate text-xs text-muted">{secondary(subject)}</span>
      </span>
      {trailing}
    </div>
  );
}

/** Workspace members and groups, for pickers. */
export function useSubjects(kinds: ReadonlyArray<Subject["type"]> = ["user", "group"]) {
  const people = useQuery({ ...workspaceMembersQuery, enabled: kinds.includes("user") });
  const groups = useQuery({ ...orpc.groups.list.queryOptions(), enabled: kinds.includes("group") });
  return useMemo(() => {
    const groupSubjects: Subject[] = (groups.data ?? []).map((g) => ({
      type: "group",
      id: g.id,
      name: g.name,
      email: null,
      image: null,
      memberCount: g.memberCount,
    }));
    return [
      ...(kinds.includes("group") ? groupSubjects : []),
      ...(kinds.includes("user") ? (people.data ?? []) : []),
    ];
  }, [groups.data, people.data, kinds]);
}

const fold = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Search field that adds a person or group. Shared by space access, page restrictions and groups.
 * `exclude` holds `subjectKey`s already chosen.
 */
export function SubjectPicker({
  onPick,
  exclude,
  kinds,
  placeholder = m.access_picker_placeholder(),
  disabled,
  className,
}: {
  onPick: (subject: Subject) => void;
  exclude?: ReadonlySet<string>;
  kinds?: ReadonlyArray<Subject["type"]>;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const all = useSubjects(kinds);
  const [query, setQuery] = useState("");
  const items = useMemo(() => {
    const q = fold(query.trim());
    return all.filter(
      (s) =>
        !exclude?.has(subjectKey(s)) &&
        (!q || fold(s.name).includes(q) || (s.email ? fold(s.email).includes(q) : false)),
    );
  }, [all, exclude, query]);

  return (
    <Autocomplete.Root
      items={items}
      filter={null}
      value={query}
      onValueChange={(value, details) => {
        if (details.reason !== "item-press") setQuery(value);
      }}
      itemToStringValue={(item: Subject) => item.name}
      autoHighlight
      openOnInputClick
      disabled={disabled}
    >
      <div className={cx("relative", className)}>
        <UserPlus
          size={16}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-subtle"
        />
        <Autocomplete.Input
          aria-label={placeholder}
          placeholder={placeholder}
          className={cx(inputClass, "pl-9 placeholder:text-subtle")}
        />
      </div>
      <Autocomplete.Portal>
        <Autocomplete.Positioner sideOffset={6} className="z-50 outline-none">
          <Autocomplete.Popup className="pop-motion w-(--anchor-width) max-w-(--available-width) overflow-hidden rounded-lg border border-line bg-raised shadow-pop outline-none">
            <Autocomplete.Empty>
              <p className="px-3 py-3 text-sm text-muted">
                {all.length ? m.access_picker_no_match() : m.common_loading()}
              </p>
            </Autocomplete.Empty>
            <Autocomplete.List className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain p-1 empty:p-0">
              {(item: Subject) => (
                <Autocomplete.Item
                  key={subjectKey(item)}
                  value={item}
                  onClick={() => {
                    onPick(item);
                    setQuery("");
                  }}
                  className="flex h-11 cursor-default items-center rounded-md px-2 outline-none select-none data-highlighted:bg-hover"
                >
                  <div className="min-w-0 flex-1">
                    <SubjectLine subject={item} size={26} />
                  </div>
                  {item.type === "group" ? (
                    <span className="ml-2 shrink-0 text-xs text-subtle">{m.access_picker_group_tag()}</span>
                  ) : null}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
