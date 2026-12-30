import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { m } from "@octavo/i18n/messages";
import type { AppOutputs } from "@octavo/api";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Menu, MenuItem } from "@octavo/ui/menu";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import {
  ArrowCounterClockwise,
  At,
  CheckCircle,
  DotsThree,
  PencilSimple,
  Trash,
} from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useRef, useState } from "react";
import { TimeAgo } from "#/components/shell/time-ago.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { linkify } from "./linkify.ts";
import { MentionField, typeAt } from "./mention-field.tsx";
import { toBody, toDraft } from "./mentions.ts";

type Thread = AppOutputs["comment"]["list"];
type Comment = Thread["comments"][number];

const MAX = 5000;

function Body({ text }: { text: string }) {
  return (
    <p className="mt-1 text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
      {linkify(text).map((segment, i) =>
        segment.kind === "link" ? (
          <a
            key={i}
            href={segment.href}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            className="underline decoration-line-strong underline-offset-2 hover:decoration-fg"
          >
            {segment.text}
          </a>
        ) : segment.kind === "person" ? (
          <span key={i} className="chip" data-chip="person">
            {segment.text}
          </span>
        ) : (
          segment.text
        ),
      )}
    </p>
  );
}

function Composer({
  pageId,
  placeholder,
  submitLabel,
  initial = "",
  autoFocus,
  pending,
  onSubmit,
  onCancel,
}: {
  pageId: string;
  placeholder: string;
  submitLabel: string;
  initial?: string;
  autoFocus?: boolean;
  pending?: boolean;
  onSubmit: (body: string) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState(() => toDraft(initial));
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const body = toBody(draft).trim();
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!body || body.length > MAX) return;
    onSubmit(body);
    setDraft(toDraft(""));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <MentionField
        rows={2}
        pageId={pageId}
        field={field}
        draft={draft}
        onChange={setDraft}
        autoFocus={autoFocus}
        maxLength={MAX}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-describedby={hintId}
        className="min-h-16 bg-raised"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
          if (e.key === "Escape" && onCancel) onCancel();
        }}
      />
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2">
          <IconButton
            label={m.tasks_mention_person()}
            size="sm"
            className="-ml-1 shrink-0 [@media(pointer:coarse)]:size-10"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => typeAt(field.current, draft, setDraft)}
          >
            <At size={16} />
          </IconButton>
          <span id={hintId} className="text-xs text-subtle [@media(hover:none)]:sr-only">
            {m.comments_composer_hint()}
          </span>
        </span>
        <span className="flex shrink-0 gap-2">
          {onCancel ? (
            <Button size="sm" variant="ghost" onClick={onCancel}>
              {m.common_cancel()}
            </Button>
          ) : null}
          <Button size="sm" variant="primary" type="submit" disabled={pending || !body}>
            {submitLabel}
          </Button>
        </span>
      </div>
    </form>
  );
}

function CommentItem({
  comment,
  actions,
  onDelete,
}: {
  comment: Comment;
  actions: ReturnType<typeof useCommentActions>;
  onDelete: (comment: Comment) => void;
}) {
  const [editing, setEditing] = useState(false);
  const name = comment.author?.name ?? m.comments_former_member();
  const edited = new Date(comment.updatedAt).getTime() - new Date(comment.createdAt).getTime() > 1000;
  const pending = comment.id.startsWith("pending-");
  return (
    <div className={cx("group/comment flex gap-3", pending && "opacity-60")}>
      <Avatar name={name} src={comment.author?.image} size={28} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-fg">{name}</span>
          <span className="shrink-0 text-xs text-subtle">
            {pending ? (
              m.comments_sending()
            ) : edited ? (
              <ParaglideMessage
                message={m.comments_time_edited}
                markup={{ time: () => <TimeAgo date={comment.createdAt} /> }}
              />
            ) : (
              <TimeAgo date={comment.createdAt} />
            )}
          </span>
          {(comment.canEdit || comment.canDelete) && !pending ? (
            <Menu
              align="end"
              trigger={
                <IconButton
                  label={m.comments_options_aria()}
                  size="sm"
                  className="ml-auto size-6 opacity-0 group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 data-[popup-open]:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  <DotsThree size={16} weight="bold" />
                </IconButton>
              }
            >
              {comment.canEdit ? (
                <MenuItem icon={<PencilSimple size={16} />} onClick={() => setEditing(true)}>
                  {m.comments_edit()}
                </MenuItem>
              ) : null}
              {comment.canDelete ? (
                <MenuItem danger icon={<Trash size={16} />} onClick={() => onDelete(comment)}>
                  {m.comments_delete()}
                </MenuItem>
              ) : null}
            </Menu>
          ) : null}
        </div>
        {editing ? (
          <div className="mt-2">
            <Composer
              pageId={comment.pageId}
              autoFocus
              initial={comment.body}
              placeholder={m.comments_edit_placeholder()}
              submitLabel={m.common_save()}
              onCancel={() => setEditing(false)}
              onSubmit={(body) => {
                setEditing(false);
                if (body !== comment.body) actions.update.mutate({ id: comment.id, body });
              }}
            />
          </div>
        ) : (
          <Body text={comment.body} />
        )}
      </div>
    </div>
  );
}

function useCommentActions(pageId: string) {
  const queryClient = useQueryClient();
  const { data: session } = useSuspenseQuery(sessionQuery);
  const key = orpc.comment.list.queryKey({ input: { pageId } });

  const patch = (update: (thread: Thread) => Thread) => {
    const previous = queryClient.getQueryData<Thread>(key);
    if (previous) queryClient.setQueryData(key, update(previous));
    return { previous };
  };
  const fail = (title: () => string) => (error: unknown, _vars: unknown, context?: { previous?: Thread }) => {
    if (context?.previous) queryClient.setQueryData(key, context.previous);
    toast.add({ title: title(), description: errorMessage(error), type: "error" });
  };
  const settle = () => queryClient.invalidateQueries({ queryKey: key });

  const create = useMutation({
    mutationFn: (input: { body: string; parentId: string | null }) =>
      client.comment.create({ pageId, ...input }),
    onMutate: ({ body, parentId }) => {
      const now = new Date();
      const optimistic: Comment = {
        id: `pending-${now.getTime()}`,
        pageId,
        parentId,
        body,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
        author: session ? { id: session.user.id, name: session.user.name, image: session.user.image } : null,
        canEdit: false,
        canDelete: false,
      };
      return patch((t) => ({ ...t, comments: [...t.comments, optimistic] }));
    },
    onError: fail(m.comments_toast_not_posted),
    onSettled: settle,
  });

  const update = useMutation({
    mutationFn: (input: { id: string; body: string }) => client.comment.update(input),
    onMutate: ({ id, body }) =>
      patch((t) => ({
        ...t,
        comments: t.comments.map((c) => (c.id === id ? { ...c, body, updatedAt: new Date() } : c)),
      })),
    onError: fail(m.comments_toast_edit_not_saved),
    onSettled: settle,
  });

  const remove = useMutation({
    mutationFn: (id: string) => client.comment.delete({ id }),
    onMutate: (id) =>
      patch((t) => ({ ...t, comments: t.comments.filter((c) => c.id !== id && c.parentId !== id) })),
    onSuccess: () => toast.add({ title: m.comments_toast_deleted() }),
    onError: fail(m.comments_toast_not_deleted),
    onSettled: settle,
  });

  const resolve = useMutation({
    mutationFn: (input: { id: string; resolved: boolean }) => client.comment.setResolved(input),
    onMutate: ({ id, resolved }) =>
      patch((t) => ({
        ...t,
        comments: t.comments.map((c) =>
          c.id === id ? { ...c, resolvedAt: resolved ? new Date() : null } : c,
        ),
      })),
    onSuccess: (_data, { resolved }) =>
      toast.add({ title: resolved ? m.comments_toast_resolved() : m.comments_toast_reopened() }),
    onError: fail(m.comments_toast_thread_not_updated),
    onSettled: settle,
  });

  return { create, update, remove, resolve };
}

function ThreadView({
  root,
  replies,
  canComment,
  canResolve,
  actions,
  onDelete,
}: {
  root: Comment;
  replies: Comment[];
  canComment: boolean;
  canResolve: boolean;
  actions: ReturnType<typeof useCommentActions>;
  onDelete: (comment: Comment) => void;
}) {
  const [replying, setReplying] = useState(false);
  const resolved = root.resolvedAt !== null;
  const pending = root.id.startsWith("pending-");
  return (
    <li className={cx("py-5", resolved && "opacity-75")}>
      <CommentItem comment={root} actions={actions} onDelete={onDelete} />
      {replies.length ? (
        <ul className="mt-4 ml-[13px] flex flex-col gap-4 border-l border-line pl-[26px]">
          {replies.map((reply) => (
            <li key={reply.id}>
              <CommentItem comment={reply} actions={actions} onDelete={onDelete} />
            </li>
          ))}
        </ul>
      ) : null}
      {pending ? null : (
        <div className="mt-3 pl-10">
          {replying ? (
            <Composer
              pageId={root.pageId}
              autoFocus
              placeholder={
                root.author
                  ? m.comments_reply_to_author({ name: root.author.name })
                  : m.comments_reply_to_thread()
              }
              submitLabel={m.comments_reply()}
              onCancel={() => setReplying(false)}
              onSubmit={(body) => {
                setReplying(false);
                actions.create.mutate({ body, parentId: root.id });
              }}
            />
          ) : (
            <div className="flex gap-1">
              {canComment && !resolved ? (
                <Button size="sm" variant="ghost" onClick={() => setReplying(true)}>
                  {m.comments_reply()}
                </Button>
              ) : null}
              {canResolve ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => actions.resolve.mutate({ id: root.id, resolved: !resolved })}
                >
                  {resolved ? <ArrowCounterClockwise size={14} /> : <CheckCircle size={14} />}
                  {resolved ? m.comments_reopen() : m.comments_resolve()}
                </Button>
              ) : null}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function CommentsSkeleton() {
  return (
    <div className="flex flex-col gap-4 py-5" aria-busy="true" aria-label={m.comments_loading_aria()}>
      {[0, 1].map((i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-7 rounded-pill" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Comment threads below a page: one level of replies, resolve/reopen, optimistic everywhere. */
export function PageComments({ pageId }: { pageId: string }) {
  const { data, isPending, isError, refetch } = useQuery(
    orpc.comment.list.queryOptions({ input: { pageId } }),
  );
  const { data: session } = useSuspenseQuery(sessionQuery);
  const actions = useCommentActions(pageId);
  const [showResolved, setShowResolved] = useState(false);
  const [confirm, setConfirm] = useState<Comment | null>(null);
  const headingId = useId();

  const comments = data?.comments ?? [];
  const roots = comments.filter((c) => c.parentId === null);
  const open = roots.filter((c) => c.resolvedAt === null);
  const resolved = roots.filter((c) => c.resolvedAt !== null);
  const repliesOf = (id: string) => comments.filter((c) => c.parentId === id);
  const canResolve = (root: Comment) =>
    Boolean(data?.canComment) &&
    (root.author?.id === session?.user.id || Boolean(data?.canModerate) || Boolean(data?.canEditPage));

  const thread = (root: Comment) => (
    <ThreadView
      key={root.id}
      root={root}
      replies={repliesOf(root.id)}
      canComment={Boolean(data?.canComment)}
      canResolve={canResolve(root)}
      actions={actions}
      onDelete={setConfirm}
    />
  );

  return (
    <section
      id="comments"
      aria-labelledby={headingId}
      className="mt-16 scroll-mt-16 border-t border-line pt-8"
    >
      <div className="flex items-baseline justify-between gap-4">
        <h2 id={headingId} className="text-md font-semibold text-fg">
          {m.comments_title()}
          {open.length ? (
            <span className="ml-2 text-sm font-normal text-subtle">
              {m.comments_open_count({ count: open.length })}
            </span>
          ) : null}
        </h2>
        {resolved.length ? (
          <button
            type="button"
            aria-expanded={showResolved}
            onClick={() => setShowResolved((v) => !v)}
            className="rounded-sm text-sm text-muted hover:text-fg"
          >
            {showResolved ? m.comments_resolved_hide() : m.comments_resolved_show({ count: resolved.length })}
          </button>
        ) : null}
      </div>

      {isPending ? (
        <CommentsSkeleton />
      ) : isError ? (
        <p className="py-5 text-sm text-muted">
          <ParaglideMessage
            message={m.comments_load_failed}
            markup={{
              retry: ({ children }) => (
                <button type="button" className="underline hover:text-fg" onClick={() => void refetch()}>
                  {children}
                </button>
              ),
            }}
          />
        </p>
      ) : (
        <>
          {open.length ? (
            <ul className="divide-y divide-line">{open.map(thread)}</ul>
          ) : (
            <p className="py-5 text-sm text-muted">
              {resolved.length ? m.comments_all_resolved() : m.comments_empty()}
            </p>
          )}
          {showResolved && resolved.length ? (
            <ul className="divide-y divide-line border-t border-line">{resolved.map(thread)}</ul>
          ) : null}
          {data?.canComment ? (
            <div className="mt-4 flex gap-3">
              <Avatar name={session?.user.name ?? ""} src={session?.user.image} size={28} className="mt-1" />
              <div className="min-w-0 flex-1">
                <Composer
                  pageId={pageId}
                  placeholder={m.comments_add_placeholder()}
                  submitLabel={m.comments_submit()}
                  pending={actions.create.isPending}
                  onSubmit={(body) => actions.create.mutate({ body, parentId: null })}
                />
              </div>
            </div>
          ) : null}
        </>
      )}

      <Dialog
        open={confirm !== null}
        onOpenChange={(value) => !value && setConfirm(null)}
        title={m.comments_delete_title()}
        description={
          confirm?.parentId === null && repliesOf(confirm.id).length
            ? m.comments_delete_description_replies()
            : m.comments_delete_description()
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              {m.common_cancel()}
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (confirm) actions.remove.mutate(confirm.id);
                setConfirm(null);
              }}
            >
              {m.comments_delete()}
            </Button>
          </>
        }
      />
    </section>
  );
}
