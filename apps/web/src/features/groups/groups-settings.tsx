import type { AppOutputs } from "@octavo/api";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { IconButton } from "@octavo/ui/icon-button";
import { Input } from "@octavo/ui/input";
import { Skeleton } from "@octavo/ui/skeleton";
import { toast } from "@octavo/ui/toast";
import { Plus, UsersThree, X } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { SubjectAvatar, SubjectLine, SubjectPicker } from "#/features/access/subject-picker.tsx";
import type { Subject } from "#/features/access/subjects.ts";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Group = AppOutputs["groups"]["list"][number];
type Member = AppOutputs["groups"]["members"][number];

const asSubject = (g: Group): Subject => ({
  type: "group",
  id: g.id,
  name: g.name,
  email: null,
  image: null,
  memberCount: g.memberCount,
});
const memberSubject = (member: Member): Subject => ({
  type: "user",
  id: member.userId,
  name: member.name,
  email: member.email,
  image: member.image,
  memberCount: null,
});
const countLabel = (count: number) => m.groups_members_count({ count });

function useRefreshGroups() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orpc.groups.key() });
}

function CreateGroupDialog({ onCreated }: { onCreated: (group: Group) => void }) {
  const refresh = useRefreshGroups();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: () => client.groups.create({ name: name.trim(), description: description.trim() }),
    onSuccess: (group) => {
      void refresh();
      reset(false);
      onCreated(group);
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setName("");
      setDescription("");
      setError(null);
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError(m.groups_error_name());
    create.mutate();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={
        <Button variant="primary">
          <Plus size={16} aria-hidden />
          {m.groups_create()}
        </Button>
      }
      title={m.groups_create()}
      footer={
        <>
          <Button variant="ghost" onClick={() => reset(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" type="submit" form="create-group" disabled={create.isPending}>
            {m.groups_create_submit()}
          </Button>
        </>
      }
    >
      <form id="create-group" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field label={m.groups_field_name()} error={error}>
          <Input
            value={name}
            maxLength={80}
            placeholder={m.groups_field_name_placeholder()}
            autoComplete="off"
            autoFocus
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </Field>
        <Field label={m.groups_field_description()}>
          <Input
            value={description}
            maxLength={500}
            autoComplete="off"
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}

function DeleteGroup({ group, onDeleted }: { group: Group; onDeleted: () => void }) {
  const refresh = useRefreshGroups();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = useMutation({
    mutationFn: () => client.groups.delete({ id: group.id }),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: m.groups_delete_toast_deleted({ name: group.name }) });
      void refresh();
      onDeleted();
    },
    // A conflict explains which restricted pages still depend on the group.
    onError: (failure) => setError(errorMessage(failure)),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setError(null);
      }}
      trigger={
        <Button variant="danger" className="mr-auto">
          {m.groups_delete()}
        </Button>
      }
      title={m.groups_delete_title({ name: group.name })}
      description={m.groups_delete_description()}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
            {m.groups_delete_confirm()}
          </Button>
        </>
      }
    >
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Dialog>
  );
}

function GroupDialog({
  group,
  canManage,
  onOpenChange,
}: {
  group: Group;
  canManage: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const refresh = useRefreshGroups();
  const queryClient = useQueryClient();
  const synced = group.source !== "octavo";
  const editable = canManage && !synced;
  const membersOptions = orpc.groups.members.queryOptions({ input: { id: group.id } });
  const { data: members } = useQuery(membersOptions);
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  const [error, setError] = useState<string | null>(null);
  const dirty = name.trim() !== group.name || description.trim() !== group.description;

  const save = useMutation({
    mutationFn: () =>
      client.groups.update({ id: group.id, name: name.trim(), description: description.trim() }),
    onSuccess: () => {
      toast.add({ title: m.groups_toast_saved() });
      void refresh();
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  const setMember = useMutation({
    mutationFn: ({ userId, add }: { userId: string; add: boolean }) =>
      add
        ? client.groups.addMember({ id: group.id, userId })
        : client.groups.removeMember({ id: group.id, userId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: membersOptions.queryKey });
      void refresh();
    },
    onError: (failure) =>
      toast.add({
        title: m.groups_members_toast_not_changed(),
        description: errorMessage(failure),
        type: "error",
      }),
  });

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={group.name}
      className="max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto"
      footer={
        editable ? (
          <>
            <DeleteGroup group={group} onDeleted={() => onOpenChange(false)} />
            <Button
              variant="primary"
              disabled={!dirty || !name.trim() || save.isPending}
              onClick={() => save.mutate()}
            >
              {m.common_save()}
            </Button>
          </>
        ) : (
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            {m.groups_close()}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-6">
        {editable ? (
          <div className="flex flex-col gap-4">
            <Field label={m.groups_field_name()} error={error}>
              <Input value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
            </Field>
            <Field label={m.groups_field_description()}>
              <Input
                value={description}
                maxLength={500}
                onChange={(e) => setDescription(e.currentTarget.value)}
              />
            </Field>
          </div>
        ) : group.description || synced ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
            {synced ? <Badge>{m.groups_source_directory()}</Badge> : null}
            {group.description}
          </p>
        ) : null}

        <section aria-labelledby="group-members" className="flex flex-col gap-3">
          <h3 id="group-members" className="text-sm font-medium text-fg">
            {members ? countLabel(members.length) : m.groups_members_title()}
          </h3>
          {editable ? (
            <SubjectPicker
              kinds={["user"]}
              placeholder={m.groups_members_add_placeholder()}
              exclude={new Set(members?.map((member) => `user:${member.userId}`))}
              onPick={(s) => setMember.mutate({ userId: s.id, add: true })}
            />
          ) : null}
          {!members ? (
            <Skeleton className="h-10 w-2/3" />
          ) : members.length ? (
            <ul className="divide-y divide-line border-y border-line">
              {members.map((member) => (
                <li key={member.userId} className="py-2">
                  <SubjectLine
                    subject={memberSubject(member)}
                    trailing={
                      editable ? (
                        <IconButton
                          label={m.groups_members_remove({ name: member.name })}
                          size="sm"
                          disabled={setMember.isPending}
                          onClick={() => setMember.mutate({ userId: member.userId, add: false })}
                        >
                          <X size={14} />
                        </IconButton>
                      ) : null
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">{m.common_nobody_yet()}</p>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/** Up to four overlapping faces and the count. */
function MemberFaces({ group }: { group: Group }) {
  const { data: members } = useQuery(orpc.groups.members.queryOptions({ input: { id: group.id } }));
  const shown = members?.slice(0, 4) ?? [];
  return (
    <span className="flex items-center gap-2">
      <span className="flex -space-x-1.5">
        {shown.map((member) => (
          <Avatar
            key={member.userId}
            name={member.name}
            src={member.image}
            size={22}
            className="ring-2 ring-panel"
          />
        ))}
      </span>
      <span className="text-xs text-muted">{countLabel(group.memberCount)}</span>
    </span>
  );
}

export function GroupsSettings() {
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const { data: groups, isPending, isError } = useQuery(orpc.groups.list.queryOptions());
  const canManage = workspace.role === "owner" || workspace.role === "admin";
  const [openId, setOpenId] = useState<string | null>(null);
  const open = groups?.find((g) => g.id === openId);

  return (
    <SettingsPage
      title={m.groups_title()}
      actions={canManage ? <CreateGroupDialog onCreated={(g) => setOpenId(g.id)} /> : null}
    >
      <SettingsSection title={groups ? m.groups_count({ count: groups.length }) : m.groups_title()}>
        {isPending ? (
          <p className="text-sm text-muted">{m.common_loading()}</p>
        ) : isError ? (
          <p className="text-sm text-danger">{m.groups_error_load()}</p>
        ) : groups.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <UsersThree size={16} aria-hidden />
            {m.groups_empty()}
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <SubjectAvatar subject={asSubject(g)} size={32} />
                <div className="min-w-0 flex-1 basis-48">
                  <p className="flex items-center gap-2 truncate text-sm font-medium text-fg">
                    {g.name}
                    {g.source !== "octavo" ? <Badge>{m.groups_source_directory()}</Badge> : null}
                  </p>
                  {g.description ? <p className="truncate text-sm text-muted">{g.description}</p> : null}
                </div>
                <MemberFaces group={g} />
                <Button size="sm" onClick={() => setOpenId(g.id)}>
                  {canManage && g.source === "octavo" ? m.groups_manage() : m.groups_view()}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </SettingsSection>
      {open ? (
        <GroupDialog
          key={open.id}
          group={open}
          canManage={canManage}
          onOpenChange={(next) => !next && setOpenId(null)}
        />
      ) : null}
    </SettingsPage>
  );
}
