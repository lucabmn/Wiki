import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { Tooltip } from "@octavo/ui/tooltip";
import { LockSimple, LockSimpleOpen, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { sessionQuery } from "#/lib/session.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { SubjectLine, SubjectPicker } from "./subject-picker.tsx";
import { type Subject, subjectKey, workspaceMembersQuery } from "./subjects.ts";

type Restrictions = AppOutputs["page"]["restrictions"];
type Kind = "view" | "edit";
type Mode = "everyone" | "only";
/** null: everyone with access to the space. */
type Draft = Record<Kind, Subject[] | null>;

const TITLES: Record<Kind, () => string> = {
  view: m.access_restrictions_view_title,
  edit: m.access_restrictions_edit_title,
};

const draftOf = (r: Restrictions): Draft => ({
  view: r.view.length ? r.view : null,
  edit: r.edit.length ? r.edit : null,
});
const signature = (list: Subject[] | null) => (list ? list.map(subjectKey).sort().join(",") : "-");
const names = (list: Subject[]) => list.map((s) => s.name).join(", ");

function Section({
  kind,
  list,
  readOnly,
  me,
  onChange,
}: {
  kind: Kind;
  list: Subject[] | null;
  readOnly: boolean;
  me: Subject | undefined;
  onChange: (list: Subject[] | null) => void;
}) {
  const id = `restrict-${kind}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="text-sm font-medium text-fg">
          {TITLES[kind]()}
        </h3>
        <div className="w-full sm:w-72">
          <Select<Mode>
            aria-label={TITLES[kind]()}
            disabled={readOnly}
            value={list ? "only" : "everyone"}
            // Whoever restricts a page stays on the list (the server adds them too).
            onValueChange={(mode) => onChange(mode === "everyone" ? null : me ? [me] : [])}
            options={[
              { value: "everyone", label: m.access_restrictions_mode_everyone() },
              { value: "only", label: m.access_restrictions_mode_only() },
            ]}
          />
        </div>
      </div>
      {list ? (
        <div className="flex flex-col gap-2">
          {readOnly ? null : (
            <SubjectPicker
              exclude={new Set(list.map(subjectKey))}
              onPick={(subject) => onChange([...list, subject])}
            />
          )}
          {list.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {list.map((s) => (
                <li key={subjectKey(s)} className="py-2">
                  <SubjectLine
                    subject={s}
                    note={me && subjectKey(me) === subjectKey(s) ? m.common_you_note() : undefined}
                    trailing={
                      readOnly ? null : (
                        <IconButton
                          label={m.access_remove_subject({ name: s.name })}
                          size="sm"
                          onClick={() => onChange(list.filter((x) => subjectKey(x) !== subjectKey(s)))}
                        >
                          <X size={14} />
                        </IconButton>
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{m.common_nobody_yet()}</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function Inherited({ items }: { items: Restrictions["inherited"] }) {
  if (!items.length) return null;
  return (
    <ul className="flex flex-col gap-2">
      {items.map((item) => (
        <li
          key={item.pageId}
          className="flex gap-2.5 rounded-md border border-line bg-raised px-3 py-2.5 text-sm text-muted"
        >
          <LockSimple size={15} weight="bold" aria-hidden className="mt-0.5 shrink-0 text-fg" />
          <span className="min-w-0">
            <ParaglideMessage
              message={m.access_restrictions_inherited_from}
              inputs={{ title: item.title || m.common_untitled() }}
              markup={{
                link: ({ children }) => (
                  <Link
                    to="/pages/$pageId"
                    params={{ pageId: item.pageId }}
                    className="font-medium text-fg underline-offset-2 hover:underline"
                  >
                    {children}
                  </Link>
                ),
              }}
            />
            {item.view.length ? (
              <span className="block">
                {m.access_restrictions_inherited_view({ names: names(item.view) })}
              </span>
            ) : null}
            {item.edit.length ? (
              <span className="block">
                {m.access_restrictions_inherited_edit({ names: names(item.edit) })}
              </span>
            ) : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Editor({
  pageId,
  restrictions,
  onDone,
}: {
  pageId: string;
  restrictions: Restrictions;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const { data: session } = useQuery(sessionQuery);
  const { data: people } = useQuery(workspaceMembersQuery);
  const me = people?.find((p) => p.id === session?.user.id);
  const [draft, setDraft] = useState<Draft>(() => draftOf(restrictions));
  const [error, setError] = useState<string | null>(null);
  const readOnly = !restrictions.canChange;
  const saved = draftOf(restrictions);
  const dirty =
    signature(draft.view) !== signature(saved.view) || signature(draft.edit) !== signature(saved.edit);

  const save = useMutation({
    mutationFn: () =>
      client.page.setRestrictions({
        id: pageId,
        view: (draft.view ?? []).map(({ type, id }) => ({ type, id })),
        edit: (draft.edit ?? []).map(({ type, id }) => ({ type, id })),
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(orpc.page.restrictions.queryKey({ input: { id: pageId } }), next);
      void queryClient.invalidateQueries({ queryKey: orpc.page.key() });
      toast.add({ title: m.access_restrictions_toast_saved() });
      onDone();
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  const set = (kind: Kind) => (list: Subject[] | null) => {
    setError(null);
    setDraft((d) => ({ ...d, [kind]: list }));
  };

  return (
    <>
      <div className="flex flex-col gap-6">
        <Inherited items={restrictions.inherited} />
        <Section kind="view" list={draft.view} readOnly={readOnly} me={me} onChange={set("view")} />
        <div className="border-t border-line" />
        <Section kind="edit" list={draft.edit} readOnly={readOnly} me={me} onChange={set("edit")} />
        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <div className="mt-6 flex justify-end gap-2">
        {readOnly ? (
          <Button variant="primary" onClick={onDone}>
            {m.access_close()}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={onDone}>
              {m.common_cancel()}
            </Button>
            <Button
              variant="primary"
              disabled={!dirty || save.isPending}
              onClick={() => {
                if (draft.view?.length === 0 || draft.edit?.length === 0) {
                  setError(m.access_restrictions_error_empty_list());
                  return;
                }
                save.mutate();
              }}
            >
              {m.common_save()}
            </Button>
          </>
        )}
      </div>
    </>
  );
}

/** Who may view and edit a page and its subpages, within what the space allows. */
export function PageRestrictionsDialog({
  pageId,
  open,
  onOpenChange,
}: {
  pageId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, isError } = useQuery({
    ...orpc.page.restrictions.queryOptions({ input: { id: pageId } }),
    enabled: open,
    staleTime: 0,
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={m.access_restrictions_title()}
      className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
    >
      {isError ? (
        <p className="text-sm text-danger">{m.access_restrictions_error_load()}</p>
      ) : !data ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : (
        // Keyed so reopening starts from the saved state.
        <Editor
          key={signature(draftOf(data).view) + signature(draftOf(data).edit)}
          pageId={pageId}
          restrictions={data}
          onDone={() => onOpenChange(false)}
        />
      )}
    </Dialog>
  );
}

/** Lock in the page header: opens the restrictions; filled while the page (or a parent) is restricted. */
export function RestrictionsButton({
  pageId,
  restricted,
  canRestrict,
}: {
  pageId: string;
  restricted: boolean;
  canRestrict: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!restricted && !canRestrict) return null;
  const label = restricted
    ? m.access_restrictions_button_restricted()
    : m.access_restrictions_button_restrict();
  return (
    <>
      <Tooltip content={label}>
        <IconButton label={label} onClick={() => setOpen(true)}>
          {restricted ? (
            <LockSimple size={18} weight="fill" className="text-mark-strong" />
          ) : (
            <LockSimpleOpen size={18} />
          )}
        </IconButton>
      </Tooltip>
      {open ? <PageRestrictionsDialog pageId={pageId} open onOpenChange={setOpen} /> : null}
    </>
  );
}
