import { m } from "@octavo/i18n/messages";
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
  if (/Android/.test(ua)) return m.security_passkeys_default_name_android();
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows Hello";
  return m.security_passkeys_default_name();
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
    if (!value) return setError(m.security_passkeys_error_name());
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
            {m.common_cancel()}
          </Button>
          <Button variant="primary" type="submit" form="passkey-name" disabled={save.isPending}>
            {save.isPending ? <Spinner className="text-on-ink" label={m.security_working()} /> : null}
            {action}
          </Button>
        </>
      }
    >
      <form id="passkey-name" onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
        <Field label={m.security_passkeys_field_name()}>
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
      toast.add({ title: m.security_passkeys_toast_removed() });
      onRemoved();
    },
    onError: (failure) =>
      toast.add({
        title: m.security_passkeys_toast_not_removed(),
        description: failure.message,
        type: "error",
      }),
  });
  const { name } = passkey;
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button
          size="sm"
          aria-label={
            name ? m.security_passkeys_remove_aria({ name }) : m.security_passkeys_remove_aria_unnamed()
          }
        >
          {m.security_passkeys_remove()}
        </Button>
      }
      title={name ? m.security_passkeys_remove_title({ name }) : m.security_passkeys_remove_title_unnamed()}
      description={m.security_passkeys_remove_description()}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {m.security_passkeys_remove()}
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
    <SettingsSection title={m.security_passkeys_title()} description={m.security_passkeys_description()}>
      <div className="flex flex-col gap-4">
        {passkeys.isPending ? (
          <p className="text-sm text-muted">{m.common_loading()}</p>
        ) : passkeys.isError ? (
          <p className="text-sm text-danger">{m.security_passkeys_error_load()}</p>
        ) : passkeys.data.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Fingerprint size={16} aria-hidden />
            {m.security_passkeys_empty()}
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {passkeys.data.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm font-medium text-fg">
                    {p.name || m.security_passkeys_unnamed()}
                  </p>
                  <p className="mt-0.5 text-sm text-muted">
                    {p.deviceType === "multiDevice"
                      ? m.security_passkeys_added_synced({ when: timeAgo(p.createdAt) })
                      : m.security_passkeys_added({ when: timeAgo(p.createdAt) })}
                  </p>
                </div>
                <div className="flex gap-2">
                  <NameDialog
                    trigger={
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={
                          p.name
                            ? m.security_passkeys_rename_aria({ name: p.name })
                            : m.security_passkeys_rename_title()
                        }
                      >
                        {m.security_passkeys_rename()}
                      </Button>
                    }
                    title={m.security_passkeys_rename_title()}
                    initial={() => p.name ?? ""}
                    action={m.common_save()}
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
                {m.security_passkeys_add()}
              </Button>
            }
            title={m.security_passkeys_add()}
            initial={defaultPasskeyName}
            action={m.security_continue()}
            onSave={async (name) => {
              await authCall(authClient.passkey.addPasskey({ name }));
              toast.add({ title: m.security_passkeys_toast_added() });
              await refresh();
            }}
          />
        ) : (
          <p className="text-sm text-muted">{m.security_passkeys_unsupported()}</p>
        )}
      </div>
    </SettingsSection>
  );
}
