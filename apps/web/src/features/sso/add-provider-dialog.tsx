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
import { errorMessage } from "#/components/shell/network-status.tsx";
import { FormError, PasswordInput } from "#/features/auth/form-bits.tsx";
import { formText } from "#/lib/form.ts";
import { client, orpc } from "#/lib/orpc.ts";

type Kind = "entra" | "oidc" | "saml";
export type DefaultRole = "admin" | "editor" | "viewer";
type CreateInput = Parameters<typeof client.sso.create>[0];
export type SsoProvider = Awaited<ReturnType<typeof client.sso.create>>;

export const DEFAULT_ROLE_OPTIONS: { value: DefaultRole; label: string }[] = [
  { value: "viewer", label: "Viewer" },
  { value: "editor", label: "Editor" },
  { value: "admin", label: "Admin" },
];

const KINDS: { kind: Kind; title: string; detail: string; icon: React.ReactNode }[] = [
  {
    kind: "entra",
    title: "Microsoft Entra ID",
    detail: "Azure AD, Microsoft 365",
    icon: <WindowsLogo size={20} aria-hidden />,
  },
  {
    kind: "oidc",
    title: "OpenID Connect",
    detail: "Okta, Google Workspace, Keycloak and others",
    icon: <Buildings size={20} aria-hidden />,
  },
  {
    kind: "saml",
    title: "SAML 2.0",
    detail: "ADFS and other SAML providers",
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
  if (!domains) return "Enter at least one email domain.";
  if (!providerId) return "Enter an ID for this connection.";
  const common = { providerId, domains, defaultRole };
  if (kind === "entra") {
    const tenantId = formText(form, "tenantId").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId))
      return "The tenant ID is a GUID. Find it on the Entra overview page.";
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
        <Field label="Directory (tenant) ID">
          <Input
            name="tenantId"
            autoComplete="off"
            spellCheck={false}
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
            required
          />
        </Field>
        <Field label="Application (client) ID">
          <Input name="clientId" autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label="Client secret" description="The secret's Value, not its Secret ID.">
          <PasswordInput name="clientSecret" autoComplete="off" required />
        </Field>
      </>
    );
  }
  if (kind === "oidc") {
    return (
      <>
        <Field label="Issuer URL" description="Must be https.">
          <Input
            name="issuer"
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://id.example.com"
            required
          />
        </Field>
        <Field label="Discovery URL" description="Only if not under the issuer.">
          <Input name="discoveryUrl" type="url" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Client ID">
          <Input name="clientId" autoComplete="off" spellCheck={false} required />
        </Field>
        <Field label="Client secret">
          <PasswordInput name="clientSecret" autoComplete="off" required />
        </Field>
        <Field label="Scopes">
          <Input name="scopes" defaultValue="openid email profile" autoComplete="off" spellCheck={false} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email claim">
            <Input name="mapEmail" placeholder="email" autoComplete="off" spellCheck={false} />
          </Field>
          <Field label="Name claim">
            <Input name="mapName" placeholder="name" autoComplete="off" spellCheck={false} />
          </Field>
        </div>
      </>
    );
  }
  return (
    <>
      <Field label="Sign-in URL (SSO URL)">
        <Input
          name="entryPoint"
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://idp.example.com/saml/sso"
          required
        />
      </Field>
      <Field label="Identity provider entity ID (issuer)">
        <Input name="idpEntityId" autoComplete="off" spellCheck={false} required />
      </Field>
      <Field label="Signing certificate" description="PEM or base64, from the provider's metadata.">
        <Textarea name="certificate" rows={4} spellCheck={false} className="font-mono text-xs" required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email attribute">
          <Input name="emailAttribute" placeholder="email" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Name attribute">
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
      toast.add({ title: `${provider.providerId} added` });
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
        <Button variant="mark">
          <Plus size={16} aria-hidden />
          Add provider
        </Button>
      }
      title={chosen ? `Add ${chosen.title}` : "Add sign-on provider"}
      footer={
        kind ? (
          <>
            <Button variant="ghost" onClick={() => setKind(null)}>
              Back
            </Button>
            <Button variant="primary" type="submit" form="add-sso-provider" disabled={create.isPending}>
              {create.isPending ? <Spinner className="text-on-ink" label="Checking" /> : null}
              Add provider
            </Button>
          </>
        ) : null
      }
    >
      {kind ? (
        <form id="add-sso-provider" onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
          <Field label="Email domains" description="Comma-separated. No public domains like gmail.com.">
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
            <Field label="Connection ID" description="Part of the callback URL.">
              <Input
                name="providerId"
                autoComplete="off"
                spellCheck={false}
                placeholder={`${kind}-company`}
                maxLength={40}
              />
            </Field>
            <Field label="Role for new people">
              <Select<DefaultRole>
                aria-label="Role for new people"
                value={defaultRole}
                onValueChange={setDefaultRole}
                options={DEFAULT_ROLE_OPTIONS}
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
                  <span className="text-sm text-muted">{k.detail}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
