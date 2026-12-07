import { m } from "@octavo/i18n/messages";
import { Button, buttonClass } from "@octavo/ui/button";
import { Spinner } from "@octavo/ui/spinner";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { AuthLayout } from "#/features/auth/auth-layout.tsx";
import { FormError } from "#/features/auth/form-bits.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/verify-email")({
  validateSearch: z.object({ token: z.string().max(2000).optional() }),
  head: () => ({ meta: [{ title: pageTitle(m.auth_verify_meta_title()) }] }),
  component: VerifyEmailPage,
});

/** The emailed link lands here; nothing happens until the person clicks (mail scanners follow links). */
function VerifyEmailPage() {
  const { token } = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!token) {
    return (
      <AuthLayout title={m.auth_check_inbox_title()} subtitle={m.auth_verify_inbox_subtitle()}>
        <Link to="/login" className={buttonClass("secondary", "lg", "w-full")}>
          {m.auth_back_to_sign_in()}
        </Link>
      </AuthLayout>
    );
  }

  async function confirm() {
    setPending(true);
    const { error } = await authClient.verifyEmail({ query: { token: token ?? "" } });
    if (error) {
      setPending(false);
      setFailed(true);
      return;
    }
    queryClient.removeQueries({ queryKey: ["session"] });
    // Someone who signed up through an invitation joins that workspace next.
    const invitations = await authClient.organization.listUserInvitations();
    const open = invitations.data?.find((i) => i.status === "pending");
    if (open) await navigate({ to: "/invite/$invitationId", params: { invitationId: open.id } });
    else await navigate({ to: "/onboarding" });
  }

  return (
    <AuthLayout title={m.auth_verify_title()}>
      <div className="flex flex-col gap-4">
        {failed ? <FormError>{m.auth_verify_error_expired()}</FormError> : null}
        {failed ? (
          <Link to="/login" className={buttonClass("primary", "lg", "w-full")}>
            {m.auth_sign_in()}
          </Link>
        ) : (
          <Button variant="primary" size="lg" className="w-full" disabled={pending} onClick={confirm}>
            {pending ? <Spinner className="text-on-ink" label={m.auth_verify_confirming()} /> : null}
            {m.auth_verify_submit()}
          </Button>
        )}
      </div>
    </AuthLayout>
  );
}
