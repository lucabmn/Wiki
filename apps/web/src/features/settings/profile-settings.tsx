import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Setting } from "#/features/integrations/integrations-settings.tsx";
import { MEMORY_NAME } from "#/features/notes/marks.tsx";
import { useMemorySettings } from "#/features/notes/memory-settings.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { SettingsPage, SettingsSection } from "./settings-page.tsx";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", editor: "Editor", viewer: "Viewer" } as const;

function MemorySection() {
  const { settings, setEnabled } = useMemorySettings();
  if (!settings) return null;
  const blocked = !settings.workspaceAiMemoryEnabled;
  return (
    <SettingsSection
      title={MEMORY_NAME}
      action={
        <Link to="/memory" className="text-sm text-muted underline-offset-2 hover:text-fg hover:underline">
          Open
        </Link>
      }
    >
      <div className="border-y border-line">
        <Setting
          title="Let AI remember"
          description={
            blocked
              ? "An admin turned this off for the workspace."
              : "Connected AI clients can read and add to your memory."
          }
          checked={settings.aiMemoryEnabled && !blocked}
          disabled={blocked}
          onChange={setEnabled}
        />
      </div>
    </SettingsSection>
  );
}

export function ProfileSettings() {
  const queryClient = useQueryClient();
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const savedName = session?.user.name ?? "";
  const [name, setName] = useState(savedName);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async (next: string) => {
      const { error: failure } = await authClient.updateUser({ name: next });
      if (failure) throw new Error(failure.message ?? "Your name could not be saved.");
    },
    onSuccess: async () => {
      toast.add({ title: "Profile saved" });
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    },
    onError: (failure) => setError(failure.message),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) {
      setError("Enter the name people know you by.");
      return;
    }
    setError(null);
    save.mutate(next);
  }

  return (
    <SettingsPage title="Profile">
      <SettingsSection title="Details">
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <div className="flex items-center gap-4">
            <Avatar name={name || savedName} src={session?.user.image} size={56} />
            <p className="text-sm text-muted">
              {ROLE_LABEL[workspace.role]} in {workspace.name}
            </p>
          </div>
          <Field label="Name" error={error ?? undefined}>
            <Input
              value={name}
              maxLength={80}
              autoComplete="name"
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <Field label="Email" description="Ask an admin to change it.">
            <Input value={session?.user.email ?? ""} readOnly disabled />
          </Field>
          <div>
            <Button variant="primary" type="submit" disabled={save.isPending || name.trim() === savedName}>
              Save
            </Button>
          </div>
        </form>
      </SettingsSection>
      <MemorySection />
    </SettingsPage>
  );
}
