import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { Fingerprint } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError } from "#/features/auth/form-bits.tsx";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { timeAgo } from "#/lib/format.ts";
import { formText } from "#/lib/form.ts";

const PASSKEYS_KEY = ["security", "passkeys"] as const;

type Passkey = { id: string; name?: string | null; createdAt: Date | string; deviceType?: string };

function defaultPasskeyName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return "Android phone";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows Hello";
  return "Passkey";
}

function NameDialog({
  trigger,
  title,
  initial,
  action,
  onSave,
}: {
  trigger: React.ReactElement;
  title: string;
  initial: () => string;
  action: string;
  onSave: (name: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: onSave,
    onSuccess: () => setOpen(false),
    onError: (failure) => setError(failure.message),
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = formText(new FormData(event.currentTarget), "name").trim();
    if (!value) return setError("Give it a name.");
    setError(null);
    save.mutate(value);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setName(initial());
        else setError(null);
      }}
      trigger={trigger}
      title={title}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="passkey-name" disabled={save.isPending}>
            {save.isPending ? <Spinner className="text-on-ink" label="Working" /> : null}
            {action}
          </Button>
        </>
      }
    >
      <form id="passkey-name" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        <Field label="Name">
          <Input
            name="name"
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
            maxLength={60}
            autoFocus
          />
        </Field>
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  );
}

function RemovePasskey({ passkey, onRemoved }: { passkey: Passkey; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => authCall(authClient.passkey.deletePasskey({ id: passkey.id })),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: "Passkey removed" });
      onRemoved();
    },
    onError: (failure) =>
      toast.add({ title: "Passkey not removed", description: failure.message, type: "error" }),
  });
  const label = passkey.name || "this passkey";
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" aria-label={`Remove ${label}`}>
          Remove
        </Button>
      }
      title={`Remove ${label}?`}
      description="You can no longer sign in with it. Delete it from the device too."
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            Remove
          </Button>
        </>
      }
    />
  );
}

export function PasskeysSection() {
  const queryClient = useQueryClient();
  const passkeys = useQuery({
    queryKey: PASSKEYS_KEY,
    queryFn: () => authCall(authClient.passkey.listUserPasskeys()) as Promise<Passkey[]>,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
  const supported = typeof window === "undefined" || typeof window.PublicKeyCredential !== "undefined";

  return (
    <SettingsSection title="Passkeys" description="Sign in with fingerprint, face or device PIN.">
      <div className="flex flex-col gap-4">
        {passkeys.isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : passkeys.isError ? (
          <p className="text-sm text-danger">Passkeys could not be loaded.</p>
        ) : passkeys.data.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Fingerprint size={16} aria-hidden />
            No passkeys yet
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {passkeys.data.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm font-medium text-fg">{p.name || "Unnamed passkey"}</p>
                  <p className="mt-0.5 text-sm text-muted">
                    Added {timeAgo(p.createdAt)}
                    {p.deviceType === "multiDevice" ? " · Synced" : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <NameDialog
                    trigger={
                      <Button size="sm" variant="ghost" aria-label={`Rename ${p.name || "passkey"}`}>
                        Rename
                      </Button>
                    }
                    title="Rename passkey"
                    initial={() => p.name ?? ""}
                    action="Save"
                    onSave={async (name) => {
                      await authCall(authClient.passkey.updatePasskey({ id: p.id, name }));
                      await refresh();
                    }}
                  />
                  <RemovePasskey passkey={p} onRemoved={() => void refresh()} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {supported ? (
          <NameDialog
            trigger={
              <Button className="self-start">
                <Fingerprint size={16} aria-hidden />
                Add passkey
              </Button>
            }
            title="Add passkey"
            initial={defaultPasskeyName}
            action="Continue"
            onSave={async (name) => {
              await authCall(authClient.passkey.addPasskey({ name }));
              toast.add({ title: "Passkey added" });
              await refresh();
            }}
          />
        ) : (
          <p className="text-sm text-muted">This browser does not support passkeys.</p>
        )}
      </div>
    </SettingsSection>
  );
}
