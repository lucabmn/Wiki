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
import { type FormEvent, useState } from "react";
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
        <CopyButton value={text} label="Copy backup codes" />
        <a
          download="octavo-backup-codes.txt"
          href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Octavo backup codes\n\n${text}\n`)}`}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-raised px-2.5 text-xs font-medium text-fg hover:border-line-strong hover:bg-hover"
        >
          <DownloadSimple size={14} aria-hidden />
          Download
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
      if (!("totpURI" in data)) return setError("Authenticator apps are not available. Ask an admin.");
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
        toast.add({ title: "Two-step verification is on" });
        void queryClient.invalidateQueries({ queryKey: ["security"] });
      }
    }
  }

  function onPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = formText(new FormData(event.currentTarget), "password");
    if (!password) return setError("Enter your password.");
    enable.mutate(password);
  }

  function onCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = formText(new FormData(event.currentTarget), "code").replace(/\s/g, "");
    if (!/^\d{6}$/.test(code)) return setError("Enter the 6-digit code from your app.");
    verify.mutate(code);
  }

  const busy = enable.isPending || verify.isPending;
  return (
    <Dialog
      open={open}
      onOpenChange={reset}
      trigger={<Button variant="primary">Turn on</Button>}
      title={
        step.kind === "password"
          ? "Turn on two-step verification"
          : step.kind === "scan"
            ? "Scan the code"
            : "Save your backup codes"
      }
      description={
        step.kind === "password"
          ? undefined
          : step.kind === "scan"
            ? "Use an authenticator app, then enter its code."
            : "Each code signs you in once if you lose your phone. They are shown only once."
      }
      footer={
        step.kind === "codes" ? (
          <Button variant="primary" onClick={() => reset(false)}>
            I saved them
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => reset(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form="two-factor-step" disabled={busy}>
              {busy ? <Spinner className="text-on-ink" label="Working" /> : null}
              {step.kind === "password" ? "Continue" : "Verify"}
            </Button>
          </>
        )
      }
    >
      {step.kind === "password" ? (
        <form id="two-factor-step" onSubmit={onPassword} noValidate className="flex flex-col gap-3">
          <Field label="Password">
            <PasswordInput name="password" autoComplete="current-password" autoFocus required />
          </Field>
          <FormError>{error}</FormError>
        </form>
      ) : step.kind === "scan" ? (
        <form id="two-factor-step" onSubmit={onCode} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            {/* The QR code needs a light ground to scan in either theme. */}
            <div className="shrink-0 rounded-md border border-line bg-white p-3">
              <QRCodeSVG value={step.totpURI} size={152} marginSize={0} title="Authenticator setup code" />
            </div>
            <div className="flex min-w-0 flex-col gap-2 text-sm text-muted">
              <p>Or enter this key:</p>
              <code className="rounded-sm bg-raised px-2 py-1 font-mono text-xs break-all text-fg">
                {secretFrom(step.totpURI)}
              </code>
              <CopyButton value={secretFrom(step.totpURI)} label="Copy setup key" className="self-start" />
            </div>
          </div>
          <Field label="6-digit code">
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
      description={codes ? "They are shown only once. Your old codes no longer work." : description}
      footer={
        codes ? (
          <Button variant="primary" onClick={() => setOpen(false)}>
            I saved them
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant={danger ? "danger" : "primary"}
              type="submit"
              form={`confirm-${action}`}
              disabled={run.isPending}
            >
              {run.isPending ? <Spinner label="Working" /> : null}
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
          id={`confirm-${action}`}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const password = formText(new FormData(event.currentTarget), "password");
            if (!password) return setError("Enter your password.");
            setError(null);
            run.mutate(password);
          }}
        >
          <Field label="Password">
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
    <SettingsSection
      title="Two-step verification"
      description="A code from an authenticator app after your password."
    >
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex flex-1 basis-60 items-center gap-2 text-sm text-fg">
          <ShieldCheck
            size={18}
            weight={enabled ? "fill" : "regular"}
            className={enabled ? "text-success" : "text-muted"}
            aria-hidden
          />
          {enabled ? "On" : "Off"}
          {enabled ? <Badge tone="success">Authenticator app</Badge> : null}
        </p>
        {!hasPassword ? (
          <p className="text-sm text-muted">Set a password first.</p>
        ) : enabled ? (
          <div className="flex gap-2">
            <PasswordConfirmDialog
              trigger={<Button>New backup codes</Button>}
              title="Make new backup codes"
              description="Your old backup codes stop working."
              action="Make new codes"
              result="Your new backup codes"
              onConfirm={async (password) => {
                const data = await authCall(authClient.twoFactor.generateBackupCodes({ password }));
                return data.backupCodes;
              }}
            />
            <PasswordConfirmDialog
              trigger={<Button>Turn off</Button>}
              title="Turn off two-step verification?"
              description="Signing in will only need your password."
              action="Turn off"
              danger
              onConfirm={async (password) => {
                await authCall(authClient.twoFactor.disable({ password }));
                toast.add({ title: "Two-step verification is off" });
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
