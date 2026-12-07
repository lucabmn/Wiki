import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { DownloadSimple, ShieldCheck } from "@phosphor-icons/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { type FormEvent, useId, useState } from "react";
import { authCall } from "#/features/auth/auth-call.ts";
import { FormError, PasswordInput } from "#/features/auth/form-bits.tsx";
import { CopyButton } from "#/features/integrations/copy.tsx";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { formText } from "#/lib/form.ts";

/** Shown exactly once, right after they are generated. */
function BackupCodes({ codes }: { codes: string[] }) {
  const text = codes.join("\n");
  return (
    <div className="flex flex-col gap-3">
      <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-md border border-line bg-raised p-4 font-mono text-sm text-fg">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <CopyButton value={text} label={m.security_two_factor_codes_copy()} />
        <a
          download="octavo-backup-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`${m.security_two_factor_codes_file_heading()}\n\n${text}\n`)}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 text-xs font-medium text-fg hover:border-line-strong hover:bg-hover"
        >
          <DownloadSimple size={14} aria-hidden />
          {m.security_two_factor_codes_download()}
        </a>
      </div>
    </div>
  );
}

function secretFrom(totpURI: string): string {
  try {
    return new URL(totpURI).searchParams.get("secret") ?? "";
  } catch {
    return "";
  }
}

type Step =
  | { kind: "password" }
  | { kind: "scan"; totpURI: string; backupCodes: string[] }
  | { kind: "codes"; backupCodes: string[] };

function EnableDialog() {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "password" });
  const [error, setError] = useState<string | null>(null);

  const enable = useMutation({
    mutationFn: (password: string) => authCall(authClient.twoFactor.enable({ password })),
    onSuccess: (data) => {
      if (!("totpURI" in data)) return setError(m.security_two_factor_error_unavailable());
      setError(null);
      setStep({ kind: "scan", totpURI: data.totpURI, backupCodes: data.backupCodes });
    },
    onError: (failure) => setError(failure.message),
  });
  const verify = useMutation({
    mutationFn: (code: string) => authCall(authClient.twoFactor.verifyTotp({ code })),
    onSuccess: () => {
      setError(null);
      // The overview refreshes when the dialog closes: refreshing now would unmount this dialog before the codes show.
      if (step.kind === "scan") setStep({ kind: "codes", backupCodes: step.backupCodes });
    },
    onError: (failure) => setError(failure.message),
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setStep({ kind: "password" });
      setError(null);
      if (step.kind === "codes") {
        toast.add({ title: m.security_two_factor_toast_on() });
        void queryClient.invalidateQueries({ queryKey: ["security"] });
      }
    }
  }

  function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = formText(new FormData(event.currentTarget), "password");
    if (!password) return setError(m.security_error_password_required());
    enable.mutate(password);
  }

  function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), "code").replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) return setError(m.security_two_factor_error_code());
    verify.mutate(code);
  }

  const busy = enable.isPending || verify.isPending;
  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button variant="primary">{m.security_two_factor_turn_on()}</Button>}
      title={
        step.kind === "password"
          ? m.security_two_factor_enable_title()
          : step.kind === "scan"
            ? m.security_two_factor_scan_title()
            : m.security_two_factor_codes_title()
      }
      description={
        step.kind === "password"
          ? undefined
          : step.kind === "scan"
            ? m.security_two_factor_scan_description()
            : m.security_two_factor_codes_description()
      }
      footer={
        step.kind === "codes" ? (
          <Button variant="primary" onClick={() => reset(false)}>
            {m.security_two_factor_codes_saved()}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="primary" type="submit" form="two-factor-step" disabled={busy}>
              {busy ? <Spinner className="text-on-ink" label={m.security_working()} /> : null}
              {step.kind === "password" ? m.security_continue() : m.security_two_factor_verify()}
            </Button>
          </>
        )
      }
    >
      {step.kind === "password" ? (
        <form id="two-factor-step" onSubmit={onPassword} noValidate className="flex flex-col gap-3">
          <Field label={m.security_field_password()}>
            <PasswordInput name="password" autoComplete="current-password" autoFocus required />
          </Field>
          <FormError>{error}</FormError>
        </form>
      ) : step.kind === "scan" ? (
        <form id="two-factor-step" onSubmit={onCode} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {/* The QR code needs a light ground to scan in either theme. */}
            <div className="shrink-0 rounded-md border border-line bg-white p-3">
              <QRCodeSVG
                value={step.totpURI}
                size={152}
                marginSize={0}
                title={m.security_two_factor_scan_qr_title()}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-2 text-sm text-muted">
              <p>{m.security_two_factor_scan_key_intro()}</p>
              <code className="rounded-sm bg-raised px-2 py-1 font-mono text-xs break-all text-fg">
                {secretFrom(step.totpURI)}
              </code>
              <CopyButton
                value={secretFrom(step.totpURI)}
                label={m.security_two_factor_scan_copy_key()}
                className="self-start"
              />
            </div>
          </div>
          <Field label={m.security_two_factor_field_code()}>
            <Input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={7}
              className="max-w-40 font-mono tracking-widest"
              autoFocus
              required
            />
          </Field>
          <FormError>{error}</FormError>
        </form>
      ) : (
        <BackupCodes codes={step.backupCodes} />
      )}
    </Dialog>
  );
}

function PasswordConfirmDialog({
  trigger,
  title,
  description,
  action,
  danger,
  onConfirm,
  result,
}: {
  trigger: React.ReactElement;
  title: string;
  description: string;
  action: string;
  danger?: boolean;
  onConfirm: (password: string) => Promise<string[] | null>;
  /** Heading shown with returned codes. */
  result?: string;
}) {
  // The action text is translated, so it cannot name the form.
  const formId = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const run = useMutation({
    mutationFn: onConfirm,
    onSuccess: (next) => {
      if (next) setCodes(next);
      else setOpen(false);
    },
    onError: (failure) => setError(failure.message),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setError(null);
          setCodes(null);
        }
      }}
      trigger={trigger}
      title={codes && result ? result : title}
      description={codes ? m.security_two_factor_new_codes_result_description() : description}
      footer={
        codes ? (
          <Button variant="primary" onClick={() => setOpen(false)}>
            {m.security_two_factor_codes_saved()}
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {m.common_cancel()}
            </Button>
            <Button
              variant={danger ? "danger" : "primary"}
              type="submit"
              form={formId}
              disabled={run.isPending}
            >
              {run.isPending ? <Spinner label={m.security_working()} /> : null}
              {action}
            </Button>
          </>
        )
      }
    >
      {codes ? (
        <BackupCodes codes={codes} />
      ) : (
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const password = formText(new FormData(event.currentTarget), "password");
            if (!password) return setError(m.security_error_password_required());
            setError(null);
            run.mutate(password);
          }}
        >
          <Field label={m.security_field_password()}>
            <PasswordInput name="password" autoComplete="current-password" autoFocus required />
          </Field>
          <FormError>{error}</FormError>
        </form>
      )}
    </Dialog>
  );
}

export function TwoFactorSection({ enabled, hasPassword }: { enabled: boolean; hasPassword: boolean }) {
  const queryClient = useQueryClient();
  return (
    <SettingsSection title={m.security_two_factor_title()} description={m.security_two_factor_description()}>
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex flex-1 basis-60 items-center gap-2 text-sm text-fg">
          <ShieldCheck
            size={18}
            weight={enabled ? "fill" : "regular"}
            className={enabled ? "text-success" : "text-muted"}
            aria-hidden
          />
          {enabled ? m.security_two_factor_on() : m.security_two_factor_off()}
          {enabled ? <Badge tone="success">{m.security_two_factor_method_app()}</Badge> : null}
        </p>
        {!hasPassword ? (
          <p className="text-sm text-muted">{m.security_two_factor_needs_password()}</p>
        ) : enabled ? (
          <div className="flex gap-2">
            <PasswordConfirmDialog
              trigger={<Button>{m.security_two_factor_new_codes()}</Button>}
              title={m.security_two_factor_new_codes_title()}
              description={m.security_two_factor_new_codes_description()}
              action={m.security_two_factor_new_codes_action()}
              result={m.security_two_factor_new_codes_result_title()}
              onConfirm={async (password) => {
                const data = await authCall(authClient.twoFactor.generateBackupCodes({ password }));
                return data.backupCodes;
              }}
            />
            <PasswordConfirmDialog
              trigger={<Button>{m.security_two_factor_turn_off()}</Button>}
              title={m.security_two_factor_disable_title()}
              description={m.security_two_factor_disable_description()}
              action={m.security_two_factor_turn_off()}
              danger
              onConfirm={async (password) => {
                await authCall(authClient.twoFactor.disable({ password }));
                toast.add({ title: m.security_two_factor_toast_off() });
                await queryClient.invalidateQueries({ queryKey: ["security"] });
                return null;
              }}
            />
          </div>
        ) : (
          <EnableDialog />
        )}
      </div>
    </SettingsSection>
  );
}
