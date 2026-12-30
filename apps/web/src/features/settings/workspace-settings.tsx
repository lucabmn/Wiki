import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { EmptyState } from "@octavo/ui/empty-state";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { WorkspaceMark } from "#/components/shell/workspace-mark.tsx";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { PublicLinksSettings } from "#/features/share/public-links-settings.tsx";
import { slugify } from "#/features/space/space-dialog.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { PictureField } from "./picture-field.tsx";
import { SettingsPage, SettingsSection } from "./settings-page.tsx";

function DeleteWorkspace({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.organization.delete({ organizationId: id });
      if (error) throw new Error(authErrorMessage(error, m.settings_workspace_error_delete()));
      const { data: others } = await authClient.organization.list();
      const next = others?.find((org) => org.id !== id);
      if (next) await authClient.organization.setActive({ organizationId: next.id });
      return Boolean(next);
    },
    onSuccess: (hasAnother) => window.location.assign(hasAnother ? "/home" : "/onboarding"),
    onError: (error) =>
      toast.add({
        title: m.settings_workspace_toast_not_deleted(),
        description: errorMessage(error, error.message),
        type: "error",
      }),
  });
  const matches = typed.trim() === name;

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-prose text-sm text-muted">{m.settings_workspace_delete_warning()}</p>
        <Button variant="danger" onClick={() => setOpen(true)}>
          {m.settings_workspace_delete()}
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setTyped("");
        }}
        title={m.settings_workspace_delete_title({ name })}
        description={m.settings_workspace_delete_description()}
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="danger" disabled={!matches || remove.isPending} onClick={() => remove.mutate()}>
              {m.settings_workspace_delete()}
            </Button>
          </>
        }
      >
        <Field label={m.settings_workspace_delete_confirm_label({ name })}>
          <Input value={typed} autoComplete="off" onChange={(e) => setTyped(e.currentTarget.value)} />
        </Field>
      </Dialog>
    </>
  );
}

export function WorkspaceSettings() {
  const queryClient = useQueryClient();
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const [name, setName] = useState(workspace.name);
  const [slug, setSlug] = useState(workspace.slug);
  const [error, setError] = useState<string | null>(null);
  const admin = workspace.role === "owner" || workspace.role === "admin";

  const save = useMutation({
    mutationFn: () => client.workspace.update({ name: name.trim(), slug: slugify(slug) }),
    onSuccess: async (saved) => {
      setSlug(saved.slug);
      toast.add({ title: m.settings_workspace_toast_saved() });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
        queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
      ]);
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  if (!admin) {
    return (
      <SettingsPage title={m.settings_nav_general()}>
        <EmptyState title={m.settings_workspace_admins_only()} />
      </SettingsPage>
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !slugify(slug)) {
      setError(m.settings_workspace_error_required());
      return;
    }
    setError(null);
    save.mutate();
  }

  const dirty = name.trim() !== workspace.name || slugify(slug) !== workspace.slug;

  return (
    <SettingsPage title={m.settings_nav_general()}>
      <SettingsSection title={m.settings_workspace_section()}>
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <Field label={m.settings_workspace_picture()}>
            <PictureField
              target="workspace"
              preview={<WorkspaceMark name={workspace.name} logo={workspace.logo} size={56} />}
              removable={Boolean(workspace.logo)}
              onChanged={() =>
                Promise.all([
                  queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
                  queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
                ])
              }
            />
          </Field>
          <Field label={m.settings_workspace_name()}>
            <Input value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
          </Field>
          <Field label={m.settings_workspace_slug()} description={m.settings_workspace_slug_hint()}>
            <Input
              value={slug}
              maxLength={80}
              onChange={(e) => setSlug(e.currentTarget.value)}
              onBlur={() => setSlug(slugify(slug))}
            />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div>
            <Button variant="primary" type="submit" disabled={!dirty || save.isPending}>
              {m.common_save()}
            </Button>
          </div>
        </form>
      </SettingsSection>
      <PublicLinksSettings />
      <SettingsSection
        title={m.settings_workspace_danger()}
        tone="danger"
        description={workspace.role === "owner" ? undefined : m.settings_workspace_owner_only()}
      >
        {workspace.role === "owner" ? <DeleteWorkspace id={workspace.id} name={workspace.name} /> : null}
      </SettingsSection>
    </SettingsPage>
  );
}
