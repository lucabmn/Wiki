import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { authClient } from "#/lib/auth-client.ts";
import { errorMessage } from "#/lib/errors.ts";
import { client } from "#/lib/orpc.ts";

/** Names a further workspace, creates it and moves the session into it. */
export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async (next: string) => {
      const created = await client.workspace.create({ name: next });
      const { error: failure } = await authClient.organization.setActive({ organizationId: created.id });
      if (failure) throw new Error(authErrorMessage(failure, m.shell_workspace_switch_failed()));
    },
    // Every cached query belongs to the old workspace: start clean.
    onSuccess: () => window.location.assign("/home"),
    onError: (failure) => setError(errorMessage(failure, m.shell_workspace_create_failed())),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) {
      setError(m.shell_workspace_create_error_name());
      return;
    }
    setError(null);
    create.mutate(next);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value);
        if (!value) {
          setName("");
          setError(null);
        }
      }}
      title={m.shell_workspace_create_title()}
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
        <Field label={m.shell_workspace_create_name()} error={error ?? undefined}>
          <Input
            value={name}
            maxLength={80}
            autoComplete="organization"
            autoFocus
            onChange={(e) => setName(e.currentTarget.value)}
          />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="primary" type="submit" disabled={create.isPending || create.isSuccess}>
            {m.shell_workspace_create_submit()}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
