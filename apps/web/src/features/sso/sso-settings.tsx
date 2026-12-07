import { m } from "@octavo/i18n/messages";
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
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError, PasswordInput } from "#/features/auth/form-bits.tsx";
import { CopyField } from "#/features/integrations/copy.tsx";
import { SettingsPage, SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { errorMessage } from "#/lib/errors.ts";
import { formText } from "#/lib/form.ts";
import { formatList } from "#/lib/format.ts";
import { client, orpc } from "#/lib/orpc.ts";
import {
  AddProviderDialog,
  type DefaultRole,
  defaultRoleOptions,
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
      toast.add({ title: m.sso_edit_toast_saved() });
      void invalidate();
    },
    onError: (failure) => setError(errorMessage(failure)),
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const domains = formText(form, "domains").trim();
    if (!domains) return setError(m.sso_edit_error_domains());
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
      trigger={<Button size="sm">{m.sso_edit()}</Button>}
      title={m.sso_edit_title({ name: provider.providerId })}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={`edit-${provider.providerId}`}
            disabled={update.isPending}
          >
            {update.isPending ? <Spinner className="text-on-ink" label={m.common_saving()} /> : null}
            {m.common_save()}
          </Button>
        </>
      }
    >
      <form id={`edit-${provider.providerId}`} onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
        <Field
          label={m.sso_field_domains()}
          description={
            provider.domainVerified ? m.sso_field_domains_hint_verified() : m.sso_field_domains_hint_edit()
          }
        >
          <Input
            name="domains"
            defaultValue={provider.domains.join(", ")}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Field label={m.sso_field_default_role()}>
          <Select<DefaultRole>
            aria-label={m.sso_field_default_role()}
            value={role}
            onValueChange={setRole}
            options={defaultRoleOptions()}
          />
        </Field>
        {provider.kind === "saml" ? (
          <Field label={m.sso_field_new_certificate()} description={m.sso_field_keep_current_hint()}>
            <Input name="certificate" autoComplete="off" spellCheck={false} className="font-mono text-xs" />
          </Field>
        ) : (
          <Field label={m.sso_field_new_client_secret()} description={m.sso_field_keep_current_hint()}>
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
      toast.add({ title: m.sso_remove_toast_removed({ name: provider.providerId }) });
      void invalidate();
    },
    onError: (failure) =>
      toast.add({
        title: m.sso_remove_toast_not_removed(),
        description: errorMessage(failure),
        type: "error",
      }),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      trigger={
        <Button size="sm" variant="ghost">
          {m.sso_remove()}
        </Button>
      }
      title={m.sso_remove_title({ name: provider.providerId })}
      description={m.sso_remove_description({ domains: formatList(provider.domains) })}
      footer={
        <>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            {m.common_cancel()}
          </Button>
          <Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {m.sso_remove()}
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
      toast.add({ title: m.sso_verify_toast_verified() });
      void invalidate();
    },
    onError: (failure) => setError(errorMessage(failure, m.sso_verify_error_not_found())),
  });
  return (
    <div className="flex flex-col gap-3 rounded-md border border-line bg-raised p-4">
      <p className="text-sm text-fg">
        {m.sso_verify_intro({ domains: formatList(provider.domains), count: provider.domains.length })}
      </p>
      {record ? (
        <>
          <CopyField label={m.sso_verify_record_name()} value={record.name} />
          <CopyField label={m.sso_verify_record_value()} value={record.value} />
          <Button className="self-start" onClick={() => check.mutate()} disabled={check.isPending}>
            {check.isPending ? <Spinner label={m.sso_checking()} /> : null}
            {m.sso_verify_check()}
          </Button>
        </>
      ) : (
        <Button className="self-start" onClick={() => start.mutate()} disabled={start.isPending}>
          {start.isPending ? <Spinner label={m.sso_working()} /> : null}
          {m.sso_verify_get_record()}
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
      toast.add({
        title: m.sso_provider_test_toast_failed(),
        description: errorMessage(failure),
        type: "error",
      });
    }
  }
  return (
    <li className="flex flex-col gap-5 py-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <span className="mt-0.5 text-muted">{KIND_ICON[provider.kind]}</span>
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
            {provider.providerId}
            {live ? (
              <Badge tone="success">{m.sso_provider_active()}</Badge>
            ) : (
              <Badge tone="danger">{m.sso_provider_not_verified()}</Badge>
            )}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {KIND_LABEL[provider.kind]} · {provider.domains.join(", ")} ·{" "}
            {m.sso_provider_joins_as({ role: provider.defaultRole })}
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
            title={live ? undefined : m.sso_provider_test_blocked()}
          >
            {testing ? (
              <Spinner label={m.sso_provider_test_redirecting()} />
            ) : (
              <ArrowSquareOut size={14} aria-hidden />
            )}
            {m.sso_provider_test()}
          </Button>
          <EditDialog provider={provider} />
          <DeleteDialog provider={provider} />
        </div>
      </div>
      {live ? null : <DomainVerification provider={provider} />}
      <details className="group">
        <summary className="cursor-pointer text-sm text-muted select-none hover:text-fg">
          {m.sso_values_summary()}
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          {provider.kind === "saml" ? (
            <>
              <CopyField label={m.sso_values_acs_url()} value={provider.urls.acsUrl} />
              <CopyField label={m.sso_values_sp_entity_id()} value={provider.urls.spEntityId} />
              <CopyField label={m.sso_values_metadata_url()} value={provider.urls.metadataUrl} />
            </>
          ) : (
            <CopyField label={m.sso_values_redirect_uri()} value={provider.urls.callbackUrl} />
          )}
          {provider.kind === "entra" ? (
            <p className="text-sm text-muted">{m.sso_values_entra_hint()}</p>
          ) : null}
        </div>
      </details>
    </li>
  );
}

export function SsoSettings() {
  const list = useQuery(orpc.sso.list.queryOptions());
  return (
    <SettingsPage title={m.common_sso()} description={m.sso_description()} actions={<AddProviderDialog />}>
      <SettingsSection title={m.sso_providers_title()}>
        {list.isPending ? (
          <p className="text-sm text-muted">{m.common_loading()}</p>
        ) : list.isError ? (
          <p className="text-sm text-danger">{errorMessage(list.error, m.sso_providers_error_load())}</p>
        ) : list.data.providers.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Buildings size={16} aria-hidden />
            {m.sso_providers_empty()}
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
