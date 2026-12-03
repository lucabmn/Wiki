import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { ArrowSquareOut, Buildings, Certificate, WindowsLogo } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError, PasswordInput } from "#/features/auth/form-bits.tsx";
import { CopyField } from "#/features/integrations/copy.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";
import { client, orpc } from "#/lib/orpc.ts";
import {
  AddProviderDialog,
  DEFAULT_ROLE_OPTIONS,
  type DefaultRole,
  type SsoProvider,
} from "./add-provider-dialog.tsx";

const KIND_LABEL = { entra: "Microsoft Entra ID", oidc: "OpenID Connect", saml: "SAML 2.0" } as const;
const KIND_ICON = {
  entra: <WindowsLogo size={18} aria-hidden />,
  oidc: <Buildings size={18} aria-hidden />,
  saml: <Certificate size={18} aria-hidden />,
} as const;

function useInvalidate() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: orpc.sso.list.key() });
}

function EditDialog({ provider }: { provider: SsoProvider }) {
  const invalidate = useInvalidate();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<DefaultRole>(provider.defaultRole);
  const [error, setError] = useState<string | null>(null);
  const update = useMutation({
    mutationFn: (input: Parameters<typeof client.sso.update>[0]) => client.sso.update(input),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: "Provider saved" });
      void invalidate();
    },
    onError: (failure) => setError(errorMessage(failure)),
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const domains = formText(form, "domains").trim();
    if (!domains) return setError("Keep at least one email domain.");
    const secret = formText(form, "clientSecret").trim();
    const certificate = formText(form, "certificate").trim();
    setError(null);
    update.mutate({
      providerId: provider.providerId,
      domains,
      defaultRole: role,
      ...(secret ? { clientSecret: secret } : {}),
      ...(certificate ? { certificate } : {}),
    });
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setRole(provider.defaultRole);
        setError(null);
      }}
      trigger={<Button size="sm">Edit</Button>}
      title={`Edit ${provider.providerId}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`edit-${provider.providerId}`}
            disabled={update.isPending}
          >
            {update.isPending ? <Spinner className="text-on-ink" label="Saving" /> : null}
            Save
          </Button>
        </>
      }
    >
      <form id={`edit-${provider.providerId}`} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label="Email domains"
          description={
            provider.domainVerified ? "Changing domains asks you to verify them again." : "Comma-separated."
          }
        >
          <Input
            name="domains"
            defaultValue={provider.domains.join(", ")}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Field label="Role for new people">
          <Select<DefaultRole>
            aria-label="Role for new people"
            value={role}
            onValueChange={setRole}
            options={DEFAULT_ROLE_OPTIONS}
          />
        </Field>
        {provider.kind === "saml" ? (
          <Field label="New signing certificate" description="Empty keeps the current one.">
            <Input name="certificate" autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          </Field>
        ) : (
          <Field label="New client secret" description="Empty keeps the current one.">
            <PasswordInput name="clientSecret" autoComplete="off" />
          </Field>
        )}
        <FormError>{error}</FormError>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ provider }: { provider: SsoProvider }) {
  const invalidate = useInvalidate();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: () => client.sso.delete({ providerId: provider.providerId }),
    onSuccess: () => {
      setOpen(false);
      toast.add({ title: `${provider.providerId} removed` });
      void invalidate();
    },
    onError: (failure) =>
      toast.add({ title: "Not removed", description: errorMessage(failure), type: "error" }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="ghost">
          Remove
        </Button>
      }
      title={`Remove ${provider.providerId}?`}
      description={`People on ${provider.domains.join(", ")} can no longer sign in through it. Passwords and passkeys keep working.`}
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

function DomainVerification({ provider }: { provider: SsoProvider }) {
  const invalidate = useInvalidate();
  const [record, setRecord] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useMutation({
    mutationFn: () => client.sso.startDomainVerification({ providerId: provider.providerId }),
    onSuccess: setRecord,
    onError: (failure) => setError(errorMessage(failure)),
  });
  const check = useMutation({
    mutationFn: () => client.sso.verifyDomain({ providerId: provider.providerId }),
    onSuccess: () => {
      toast.add({ title: "Domain verified" });
      void invalidate();
    },
    onError: (failure) => setError(errorMessage(failure, "Record not found yet. DNS can take a while.")),
  });
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-raised p-4">
      <p className="text-sm text-fg">
        Add a DNS TXT record to {provider.domains.join(", ")} to prove you own
        {provider.domains.length > 1 ? " them" : " it"}.
      </p>
      {record ? (
        <>
          <CopyField label="Record name" value={record.name} />
          <CopyField label="Record value" value={record.value} />
          <Button className="self-start" onClick={() => check.mutate()} disabled={check.isPending}>
            {check.isPending ? <Spinner label="Checking" /> : null}
            Check record
          </Button>
        </>
      ) : (
        <Button className="self-start" onClick={() => start.mutate()} disabled={start.isPending}>
          {start.isPending ? <Spinner label="Working" /> : null}
          Get DNS record
        </Button>
      )}
      <FormError>{error}</FormError>
    </div>
  );
}

function ProviderCard({
  provider,
  verificationRequired,
}: {
  provider: SsoProvider;
  verificationRequired: boolean;
}) {
  const [testing, setTesting] = useState(false);
  const live = provider.domainVerified || !verificationRequired;
  async function testSignIn() {
    setTesting(true);
    try {
      await authCall(
        authClient.signIn.sso({
          providerId: provider.providerId,
          callbackURL: "/settings/sso",
          errorCallbackURL: "/login?error=sso",
        }),
      );
    } catch (failure) {
      setTesting(false);
      toast.add({ title: "Could not start sign-in", description: errorMessage(failure), type: "error" });
    }
  }
  return (
    <li className="flex flex-col gap-5 py-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span className="mt-0.5 text-muted">{KIND_ICON[provider.kind]}</span>
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
            {provider.providerId}
            {live ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Domain not verified</Badge>}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {KIND_LABEL[provider.kind]} · {provider.domains.join(", ")} · New people join as{" "}
            {provider.defaultRole}
          </p>
          <p className="mt-0.5 truncate font-mono text-xs text-subtle" title={provider.issuer}>
            {provider.kind === "saml" ? provider.idpEntityId : provider.issuer}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={testSignIn}
            disabled={!live || testing}
            title={live ? undefined : "Verify the domain first"}
          >
            {testing ? <Spinner label="Redirecting" /> : <ArrowSquareOut size={14} aria-hidden />}
            Test sign-in
          </Button>
          <EditDialog provider={provider} />
          <DeleteDialog provider={provider} />
        </div>
      </div>
      {live ? null : <DomainVerification provider={provider} />}
      <details className="group">
        <summary className="cursor-pointer text-sm text-muted select-none hover:text-fg">
          Values for your identity provider
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          {provider.kind === "saml" ? (
            <>
              <CopyField label="ACS URL (reply URL)" value={provider.urls.acsUrl} />
              <CopyField label="SP entity ID (audience)" value={provider.urls.spEntityId} />
              <CopyField label="SP metadata URL" value={provider.urls.metadataUrl} />
            </>
          ) : (
            <CopyField label="Redirect URI" value={provider.urls.callbackUrl} />
          )}
          {provider.kind === "entra" ? (
            <p className="text-sm text-muted">
              Add it in Entra under Authentication › Web › Redirect URIs. Grant openid, email and profile.
            </p>
          ) : null}
        </div>
      </details>
    </li>
  );
}

export function SsoSettings() {
  const list = useQuery(orpc.sso.list.queryOptions());
  return (
    <SettingsPage
      title="Single sign-on"
      description="People sign in with their work email. Passwords and passkeys keep working."
      actions={<AddProviderDialog />}
    >
      <SettingsSection title="Providers">
        {list.isPending ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : list.isError ? (
          <p className="text-sm text-danger">{errorMessage(list.error, "Providers could not be loaded.")}</p>
        ) : list.data.providers.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Buildings size={16} aria-hidden />
            No providers yet
          </p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {list.data.providers.map((p) => (
              <ProviderCard
                key={p.providerId}
                provider={p}
                verificationRequired={list.data.domainVerificationRequired}
              />
            ))}
          </ul>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
