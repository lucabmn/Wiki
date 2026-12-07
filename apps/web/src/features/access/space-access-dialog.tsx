import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Dialog } from "@octavo/ui/dialog";
import { IconButton } from "@octavo/ui/icon-button";
import { Select } from "@octavo/ui/select";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { Buildings, Robot, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { errorMessage } from "#/lib/errors.ts";
import { sessionQuery } from "#/lib/session.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { SubjectLine, SubjectPicker } from "./subject-picker.tsx";
import {
  AI_ACCESS_LABELS,
  type AccessLevel,
  type AiAccess,
  DEFAULT_ACCESS_LABELS,
  type DefaultAccess,
  LEVEL_LABELS,
  type Subject,
  subjectKey,
  workspaceMembersQuery,
} from "./subjects.ts";

type Access = AppOutputs["space"]["access"];
type Space = Pick<AppOutputs["space"]["get"], "id" | "name">;

// Called while rendering, so the labels follow the reader's language.
const options = <T extends string>(labels: Record<T, () => string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value]() }));

type Change =
  | { kind: "settings"; defaultAccess?: DefaultAccess; aiAccess?: AiAccess }
  | { kind: "grant"; subject: Subject; level: AccessLevel | null };

function apply(access: Access, change: Change): Access {
  if (change.kind === "settings") {
    return {
      ...access,
      ...(change.defaultAccess ? { defaultAccess: change.defaultAccess } : {}),
      ...(change.aiAccess ? { aiAccess: change.aiAccess } : {}),
    };
  }
  const key = subjectKey(change.subject);
  const { level } = change;
  const rest = access.grants.filter((g) => subjectKey(g) !== key);
  if (!level) return { ...access, grants: rest };
  const existing = access.grants.find((g) => subjectKey(g) === key);
  return {
    ...access,
    grants: existing
      ? access.grants.map((g) => (subjectKey(g) === key ? { ...g, level } : g))
      : [...rest, { ...change.subject, level, createdAt: new Date() }],
  };
}

/** Everyone's default level, grants for people and groups, and the space's AI setting. Space managers only. */
export function SpaceAccessDialog({
  space,
  open,
  onOpenChange,
}: {
  space: Space;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const accessOptions = orpc.space.access.queryOptions({ input: { id: space.id } });
  const key = accessOptions.queryKey;
  const { data: access, isError } = useQuery({ ...accessOptions, enabled: open });
  const { data: workspace } = useQuery(orpc.workspace.get.queryOptions());
  const { data: people } = useQuery(workspaceMembersQuery);
  const { data: session } = useQuery(sessionQuery);
  const [addLevel, setAddLevel] = useState<AccessLevel>("edit");

  const change = useMutation({
    mutationFn: (c: Change) =>
      c.kind === "settings"
        ? client.space.updateAccess({ id: space.id, defaultAccess: c.defaultAccess, aiAccess: c.aiAccess })
        : c.level
          ? client.space.setGrant({
              id: space.id,
              subjectType: c.subject.type,
              subjectId: c.subject.id,
              level: c.level,
            })
          : client.space.removeGrant({ id: space.id, subjectType: c.subject.type, subjectId: c.subject.id }),
    onMutate: async (c) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Access>(key);
      if (previous) queryClient.setQueryData<Access>(key, apply(previous, c));
      return { previous };
    },
    onSuccess: (next) => queryClient.setQueryData(key, next),
    onError: (error, _c, ctx) => {
      if (ctx?.previous) queryClient.setQueryData(key, ctx.previous);
      toast.add({
        title: m.access_space_toast_not_changed(),
        description: errorMessage(error),
        type: "error",
      });
    },
    // Lock marks, capabilities and the sidebar follow the new settings.
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.space.key() }),
  });

  const taken = new Set(access?.grants.map(subjectKey));
  const levelOptions = options(LEVEL_LABELS);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={m.access_space_title({ space: space.name })}
      className="max-h-[calc(100dvh-2rem)] w-[min(36rem,calc(100vw-2rem))] overflow-y-auto"
    >
      {isError ? (
        <p className="text-sm text-danger">{m.access_space_error_load()}</p>
      ) : !access ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-10 w-1/2" />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-3">
            <SubjectPicker
              className="min-w-0 flex-1"
              exclude={taken}
              onPick={(subject) => change.mutate({ kind: "grant", subject, level: addLevel })}
            />
            <div className="w-36 shrink-0">
              <Select<AccessLevel>
                aria-label={m.access_space_add_level_aria()}
                value={addLevel}
                onValueChange={setAddLevel}
                options={levelOptions}
              />
            </div>
            <span className="w-7 shrink-0" />
          </div>

          <ul className="divide-y divide-line border-y border-line">
            <li className="flex items-center gap-3 py-2.5">
              <span
                aria-hidden
                className="inline-flex size-7 shrink-0 items-center justify-center rounded-pill border border-line bg-active text-muted"
              >
                <Buildings size={15} weight="bold" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-fg">
                  {workspace
                    ? m.access_space_everyone_in({ workspace: workspace.name })
                    : m.access_space_everyone_in_workspace()}
                </span>
                <span className="block truncate text-xs text-muted">
                  {people ? m.access_members_count({ count: people.length }) : " "}
                </span>
              </span>
              <div className="w-36 shrink-0">
                <Select<DefaultAccess>
                  aria-label={m.access_space_default_aria()}
                  value={access.defaultAccess}
                  onValueChange={(defaultAccess) => change.mutate({ kind: "settings", defaultAccess })}
                  options={options(DEFAULT_ACCESS_LABELS)}
                />
              </div>
              <span className="w-7 shrink-0" />
            </li>
            {access.grants.map((grant) => (
              <li key={subjectKey(grant)} className="py-2.5">
                <SubjectLine
                  subject={grant}
                  note={
                    grant.type === "user" && grant.id === session?.user.id ? m.common_you_note() : undefined
                  }
                  trailing={
                    <>
                      <div className="w-36 shrink-0">
                        <Select<AccessLevel>
                          aria-label={m.access_space_grant_aria({ name: grant.name })}
                          value={grant.level}
                          onValueChange={(level) => change.mutate({ kind: "grant", subject: grant, level })}
                          options={levelOptions}
                        />
                      </div>
                      <IconButton
                        label={m.access_remove_subject({ name: grant.name })}
                        size="sm"
                        onClick={() => change.mutate({ kind: "grant", subject: grant, level: null })}
                      >
                        <X size={14} />
                      </IconButton>
                    </>
                  }
                />
              </li>
            ))}
          </ul>

          <div className="flex items-center gap-3">
            <span
              aria-hidden
              className="inline-flex size-7 shrink-0 items-center justify-center rounded-pill border border-line bg-active text-muted"
            >
              <Robot size={15} weight="bold" />
            </span>
            <span className="min-w-0 flex-1 text-sm text-fg">{m.access_space_ai_access()}</span>
            <div className="w-36 shrink-0">
              <Select<AiAccess>
                aria-label={m.access_space_ai_access()}
                value={access.aiAccess}
                onValueChange={(aiAccess) => change.mutate({ kind: "settings", aiAccess })}
                options={options(AI_ACCESS_LABELS)}
              />
            </div>
            <span className="w-7 shrink-0" />
          </div>
        </div>
      )}
    </Dialog>
  );
}
