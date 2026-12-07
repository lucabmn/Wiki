import { m } from "@octavo/i18n/messages";
import { IconButton } from "@octavo/ui/icon-button";
import { Input } from "@octavo/ui/input";
import { Eye, EyeSlash, WarningCircle } from "@phosphor-icons/react";
import { Link, type LinkProps } from "@tanstack/react-router";
import { type ComponentProps, type ReactNode, useState } from "react";

/** Password field with a show/hide toggle. Pasting and password managers keep working. */
export function PasswordInput(props: Omit<ComponentProps<typeof Input>, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input {...props} type={visible ? "text" : "password"} className="pr-10" spellCheck={false} />
      <IconButton
        label={visible ? m.auth_password_hide() : m.auth_password_show()}
        size="sm"
        className="absolute top-1 right-1"
        onClick={() => setVisible((v) => !v)}
        aria-pressed={visible}
      >
        {visible ? <EyeSlash size={16} /> : <Eye size={16} />}
      </IconButton>
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="flex gap-2 text-sm text-danger">
      <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

export function TextLink({ className, ...props }: LinkProps & { className?: string; children: ReactNode }) {
  return (
    <Link
      {...props}
      className={`rounded-xs text-fg underline decoration-line-strong underline-offset-4 hover:decoration-mark ${className ?? ""}`}
    />
  );
}

export function Divider({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 text-xs text-subtle">
      <span className="h-px flex-1 bg-line" />
      {children}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

/** Only same-origin paths are accepted as a return target. */
export function safeRedirect(value: string | undefined, fallback = "/home"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  try {
    const url = new URL(value, "http://octavo.invalid");
    return url.origin === "http://octavo.invalid" ? `${url.pathname}${url.search}${url.hash}` : fallback;
  } catch {
    return fallback;
  }
}

type AuthError = { status?: number; code?: string; message?: string } | null | undefined;

/** One message per failure that never says whether an account exists. */
export function signInErrorMessage(error: AuthError): string {
  if (!error) return "";
  if (error.status === 429) return m.common_error_rate_limited();
  if (error.code === "EMAIL_NOT_VERIFIED") return m.auth_login_error_email_not_verified();
  return m.auth_login_error_credentials();
}

/** After a sign-in, Better Auth may hand back where to go next (a pending OAuth authorisation). */
export function continuationUrl(data: unknown): string | null {
  if (typeof data !== "object" || data === null) return null;
  const { redirect, url } = data as { redirect?: unknown; url?: unknown };
  return redirect === true && typeof url === "string" ? url : null;
}
