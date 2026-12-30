import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { cx } from "@octavo/ui/cx";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Spinner } from "@octavo/ui/spinner";
import { Textarea } from "@octavo/ui/textarea";
import { toast } from "@octavo/ui/toast";
import { Buildings, Certificate, Plus, WindowsLogo } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { FormError, PasswordInput } from "#/features/auth/form-bits.tsx";
import { errorMessage } from "#/lib/errors.ts";
import { formText } from "#/lib/form.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Kind = "entra" | "oidc" | "saml";
export type DefaultRole = "admin" | "editor" | "viewer";
type CreateInput = Parameters<typeof client.sso.create>[0];
export type SsoProvider = Awaited<ReturnType<typeof client.sso.create>>;

/** Built while rendering, so the labels follow the reader's language. */
export const defaultRoleOptions = (): { value: DefaultRole; label: string }[] => [
  { value: "viewer", label: m.common_role_viewer() },
  { value: "editor", label: m.common_role_editor() },
  { value: "admin", label: m.common_role_admin() },
];

// Titles are product and protocol names, the same in every language.
const KINDS: { kind: Kind; title: string; detail: () => string; icon: React.ReactNode }[] = [
  {
    kind: "entra",
    title: "Microsoft Entra ID",
    detail: () => "Azure AD, Microsoft 365",
    icon: <WindowsLogo size={20} aria-hidden />,
  },
  {
    kind: "oidc",
    title: "OpenID Connect",
    detail: m.sso_kind_oidc_detail,
    icon: <Buildings size={20} aria-hidden />,
  },
  {
    kind: "saml",
    title: "SAML 2.0",
    detail: m.sso_kind_saml_detail,
    icon: <Certificate size={20} aria-hidden />,
  },
];

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

function buildInput(kind: Kind, form: FormData, defaultRole: DefaultRole): CreateInput | string {
  const domains = formText(form, "domains").trim();
  const firstDomain = domains.split(/[\s,]+/)[0] ?? "";
  const providerId = slug(
    formText(form, "providerId").trim() || `${kind}-${firstDomain.split(".")[0] ?? ""}`,
  );
  if (!domains) return m.sso_add_error_domains();
  if (!providerId) return m.sso_add_error_connection_id();
  const common = { providerId, domains, defaultRole };
  if (kind === "entra") {
    const tenantId = formText(form, "tenantId").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId))
      return m.sso_add_error_tenant_id();
    return {
      kind,
      ...common,
      tenantId,
      clientId: formText(form, "clientId").trim(),
      clientSecret: formText(form, "clientSecret").trim(),
    };
  }
  if (kind === "oidc") {
    const discoveryUrl = formText(form, "discoveryUrl").trim();
    const mapping = {
      email: formText(form, "mapEmail").trim() || undefined,
      name: formText(form, "mapName").trim() || undefined,
    };
    return {
      kind,
      ...common,
      issuer: formText(form, "issuer").trim(),
      ...(discoveryUrl ? { discoveryUrl } : {}),
      clientId: formText(form, "clientId").trim(),
      clientSecret: formText(form, "clientSecret").trim(),
      scopes: formText(form, "scopes")
        .split(/[\s,]+/)
        .filter(Boolean),
      mapping,
    };
  }
  const emailAttribute = formText(form, "emailAttribute").trim();
  const nameAttribute = formText(form, "nameAttribute").trim();
  return {
    kind,
    ...common,
    entryPoint: formText(form, "entryPoint").trim(),
    idpEntityId: formText(form, "idpEntityId").trim(),
    certificate: formText(form, "certificate").trim(),
    ...(emailAttribute ? { emailAttribute } : {}),
    ...(nameAttribute ? { nameAttribute } : {}),
  };
}

function KindFields({ kind }: { kind: Kind }) {
  if (kind === "entra") {
    return (
      <>
        <Field label={m.sso_field_tenant_id()}>
          <Input
            name="tenantId"
            autoComplete="off"
            spellCheck={false}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            required
          />
        </Field>
        <Field label={m.sso_field_application_id()}>
          <Input name="clientId" autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label={m.sso_field_client_secret()} description={m.sso_field_client_secret_hint_entra()}>
          <PasswordInput name="clientSecret" autoComplete="off" required />
        </Field>
      </>
    );
  }
  if (kind === "oidc") {
    return (
      <>
        <Field label={m.sso_field_issuer()} description={m.sso_field_issuer_hint()}>
          <Input
            name="issuer"
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://id.example.com"
            required
          />
        </Field>
        <Field label={m.sso_field_discovery_url()} description={m.sso_field_discovery_url_hint()}>
          <Input name="discoveryUrl" type="url" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={m.sso_field_client_id()}>
          <Input name="clientId" autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label={m.sso_field_client_secret()}>
          <PasswordInput name="clientSecret" autoComplete="off" required />
        </Field>
        <Field label={m.sso_field_scopes()}>
          <Input name="scopes" defaultValue="openid email profile" autoComplete="off" spellCheck={false} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={m.sso_field_email_claim()}>
            <Input name="mapEmail" placeholder="email" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={m.sso_field_name_claim()}>
            <Input name="mapName" placeholder="name" autoComplete="off" spellCheck={false} />
          </Field>
        </div>
      </>
    );
  }
  return (
    <>
      <Field label={m.sso_field_entry_point()}>
        <Input
          name="entryPoint"
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://idp.example.com/saml/sso"
          required
        />
      </Field>
      <Field label={m.sso_field_idp_entity_id()}>
        <Input name="idpEntityId" autoComplete="off" spellCheck={false} required />
      </Field>
      <Field label={m.sso_field_certificate()} description={m.sso_field_certificate_hint()}>
        <Textarea name="certificate" rows={4} spellCheck={false} className="font-mono text-xs" required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={m.sso_field_email_attribute()}>
          <Input name="emailAttribute" placeholder="email" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={m.sso_field_name_attribute()}>
          <Input name="nameAttribute" placeholder="displayName" autoComplete="off" spellCheck={false} />
        </Field>
      </div>
    </>
  );
}

export function AddProviderDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind | null>(null);
  const [defaultRole, setDefaultRole] = useState<DefaultRole>("viewer");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (input: CreateInput) => client.sso.create(input),
    onSuccess: (provider) => {
      void queryClient.invalidateQueries({ queryKey: orpc.sso.list.key() });
      setOpen(false);
      setKind(null);
      toast.add({ title: m.sso_add_toast_added({ name: provider.providerId }) });
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setKind(null);
      setError(null);
      setDefaultRole("viewer");
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!kind) return;
    const input = buildInput(kind, new FormData(event.currentTarget), defaultRole);
    if (typeof input === "string") return setError(input);
    setError(null);
    create.mutate(input);
  }

  const chosen = KINDS.find((k) => k.kind === kind);
  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      trigger={
        <Button variant="primary">
          <Plus size={16} aria-hidden />
          {m.sso_add_provider()}
        </Button>
      }
      title={chosen ? m.sso_add_title_kind({ provider: chosen.title }) : m.sso_add_title()}
      footer={
        kind ? (
          <>
            <Button variant="ghost" onClick={() => setKind(null)}>
              {m.sso_add_back()}
            </Button>
            <Button variant="primary" type="submit" form="add-sso-provider" disabled={create.isPending}>
              {create.isPending ? <Spinner className="text-on-ink" label={m.sso_checking()} /> : null}
              {m.sso_add_provider()}
            </Button>
          </>
        ) : null
      }
    >
      {kind ? (
        <form id="add-sso-provider" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field label={m.sso_field_domains()} description={m.sso_field_domains_hint()}>
            <Input
              name="domains"
              autoComplete="off"
              spellCheck={false}
              placeholder="fernhill.com"
              autoFocus
              required
            />
          </Field>
          <KindFields kind={kind} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={m.sso_field_connection_id()} description={m.sso_field_connection_id_hint()}>
              <Input
                name="providerId"
                autoComplete="off"
                spellCheck={false}
                placeholder={`${kind}-company`}
                maxLength={40}
              />
            </Field>
            <Field label={m.sso_field_default_role()}>
              <Select<DefaultRole>
                aria-label={m.sso_field_default_role()}
                value={defaultRole}
                onValueChange={setDefaultRole}
                options={defaultRoleOptions()}
              />
            </Field>
          </div>
          <FormError>{error}</FormError>
        </form>
      ) : (
        <ul className="flex flex-col gap-2">
          {KINDS.map((k) => (
            <li key={k.kind}>
              <button
                type="button"
                onClick={() => setKind(k.kind)}
                className={cx(
                  "flex w-full items-start gap-3 rounded-md border border-line bg-raised p-3 text-left",
                  "transition-colors duration-(--dur-fast) ease-out hover:border-line-strong hover:bg-hover",
                )}
              >
                <span className="mt-0.5 text-fg">{k.icon}</span>
                <span className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium text-fg">{k.title}</span>
                  <span className="text-sm text-muted">{k.detail()}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
