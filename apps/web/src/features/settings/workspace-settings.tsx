import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { EmptyState } from "@octavo/ui/empty-state";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { slugify } from "#/features/space/space-dialog.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { SettingsPage, SettingsSection } from "./settings-page.tsx";

function DeleteWorkspace({ id, name }: { id: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await authClient.organization.delete({ organizationId: id });
      if (error) throw new Error(error.message ?? "The workspace could not be deleted.");
      const { data: others } = await authClient.organization.list();
      const next = others?.find((org) => org.id !== id);
      if (next) await authClient.organization.setActive({ organizationId: next.id });
      return Boolean(next);
    },
    onSuccess: (hasAnother) => window.location.assign(hasAnother ? "/home" : "/onboarding"),
    onError: (error) =>
      toast.add({
        title: "Workspace not deleted",
        description: errorMessage(error, error.message),
        type: "error",
      }),
  });
  const matches = typed.trim() === name;

  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-prose text-sm text-muted">
          Deletes all spaces, pages, comments, files and API keys. Members lose access at once.
        </p>
        <Button variant="danger" onClick={() => setOpen(true)}>
          Delete workspace
        </Button>
      </div>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setTyped("");
        }}
        title={`Delete ${name}?`}
        description="Deletes all spaces, pages, comments, files and API keys. This cannot be undone."
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" disabled={!matches || remove.isPending} onClick={() => remove.mutate()}>
              Delete workspace
            </Button>
          </>
        }
      >
        <Field label={`Type ${name} to confirm`}>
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
      toast.add({ title: "Workspace saved" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: orpc.workspace.key() }),
        queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
      ]);
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  if (!admin) {
    return (
      <SettingsPage title="General">
        <EmptyState title="Only admins can change this." />
      </SettingsPage>
    );
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !slugify(slug)) {
      setError("The workspace needs a name and a URL name.");
      return;
    }
    setError(null);
    save.mutate();
  }

  const dirty = name.trim() !== workspace.name || slugify(slug) !== workspace.slug;

  return (
    <SettingsPage title="General">
      <SettingsSection title="Workspace">
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <Field label="Name">
            <Input value={name} maxLength={80} onChange={(e) => setName(e.currentTarget.value)} />
          </Field>
          <Field label="URL name" description="Used in invitation links.">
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
              Save
            </Button>
          </div>
        </form>
      </SettingsSection>
      <SettingsSection
        title="Danger zone"
        tone="danger"
        description={workspace.role === "owner" ? undefined : "Only the owner can delete the workspace."}
      >
        {workspace.role === "owner" ? <DeleteWorkspace id={workspace.id} name={workspace.name} /> : null}
      </SettingsSection>
    </SettingsPage>
  );
}
