import { m } from "@octavo/i18n/messages";
import { Badge } from "@octavo/ui/badge";
import { Button } from "@octavo/ui/button";
import { Dialog } from "@octavo/ui/dialog";
import { toast } from "@octavo/ui/toast";
import { DeviceMobile, Desktop } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { authCall } from "#/features/auth/auth-call.ts";
import { SettingsSection } from "#/features/settings/settings-page.tsx";
import { authClient } from "#/lib/auth-client.ts";
import { timeAgo } from "#/lib/format.ts";
import { describeUserAgent } from "./user-agent.ts";

const SESSIONS_KEY = ["security", "sessions"] as const;

type SessionRow = {
  id: string;
  token: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
};

export function SessionsSection({ currentSessionId }: { currentSessionId: string }) {
  const queryClient = useQueryClient();
  const [confirmAll, setConfirmAll] = useState(false);
  const sessions = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: () => authCall(authClient.listSessions()) as Promise<SessionRow[]>,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY });

  const revoke = useMutation({
    mutationFn: (token: string) => authCall(authClient.revokeSession({ token })),
    onSuccess: () => toast.add({ title: m.security_sessions_toast_signed_out() }),
    onError: (failure) =>
      toast.add({
        title: m.security_sessions_toast_not_signed_out(),
        description: failure.message,
        type: "error",
      }),
    onSettled: refresh,
  });
  const revokeOthers = useMutation({
    mutationFn: () => authCall(authClient.revokeOtherSessions()),
    onSuccess: () => {
      setConfirmAll(false);
      toast.add({ title: m.security_sessions_toast_others_signed_out() });
    },
    onError: (failure) =>
      toast.add({
        title: m.security_sessions_toast_not_signed_out(),
        description: failure.message,
        type: "error",
      }),
    onSettled: refresh,
  });

  const rows = [...(sessions.data ?? [])].sort((a, b) =>
    a.id === currentSessionId
      ? -1
      : b.id === currentSessionId
        ? 1
        : +new Date(b.updatedAt) - +new Date(a.updatedAt),
  );
  const others = rows.filter((s) => s.id !== currentSessionId).length;

  return (
    <SettingsSection title={m.security_sessions_title()}>
      <div className="flex flex-col gap-4">
        {sessions.isPending ? (
          <p className="text-sm text-muted">{m.common_loading()}</p>
        ) : sessions.isError ? (
          <p className="text-sm text-danger">{m.security_sessions_error_load()}</p>
        ) : (
          <ul className="divide-y divide-line border-y border-line">
            {rows.map((s) => {
              const device = describeUserAgent(s.userAgent);
              const current = s.id === currentSessionId;
              const Icon = device.mobile ? DeviceMobile : Desktop;
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <Icon size={20} className="shrink-0 text-muted" aria-hidden />
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
                      {device.label}
                      {current ? <Badge tone="mark">{m.security_sessions_this_device()}</Badge> : null}
                    </p>
                    <p className="mt-0.5 text-sm text-muted">
                      {s.ipAddress ? (
                        <span className="font-mono text-xs">{s.ipAddress}</span>
                      ) : (
                        m.security_sessions_unknown_address()
                      )}
                      {" · "}
                      {current
                        ? m.security_sessions_active_now()
                        : m.security_sessions_last_active({ when: timeAgo(s.updatedAt) })}
                      {" · "}
                      {m.security_sessions_signed_in({ when: timeAgo(s.createdAt) })}
                    </p>
                  </div>
                  {current ? null : (
                    <Button
                      size="sm"
                      disabled={revoke.isPending && revoke.variables === s.token}
                      onClick={() => revoke.mutate(s.token)}
                      aria-label={m.security_sessions_sign_out_aria({ device: device.label })}
                    >
                      {m.security_sessions_sign_out()}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {others > 0 ? (
          <Dialog
            open={confirmAll}
            onOpenChange={setConfirmAll}
            trigger={<Button className="self-start">{m.security_sessions_sign_out_others()}</Button>}
            title={m.security_sessions_sign_out_others_title()}
            description={m.security_sessions_sign_out_others_description({ count: others })}
            footer={
              <>
                <Button variant="ghost" onClick={() => setConfirmAll(false)}>
                  {m.common_cancel()}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => revokeOthers.mutate()}
                  disabled={revokeOthers.isPending}
                >
                  {m.security_sessions_sign_out_others()}
                </Button>
              </>
            }
          />
        ) : null}
      </div>
    </SettingsSection>
  );
}
