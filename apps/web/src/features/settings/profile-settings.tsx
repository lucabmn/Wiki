import { getLocale, LOCALE_NAMES, locales } from "@octavo/i18n/locale";
import { m } from "@octavo/i18n/messages";
import { Avatar } from "@octavo/ui/avatar";
import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Select } from "@octavo/ui/select";
import { Switch } from "@octavo/ui/switch";
import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { authErrorMessage } from "#/features/auth/auth-call.ts";
import { authClient } from "#/lib/auth-client.ts";
import { errorMessage } from "#/lib/errors.ts";
import { changeLocale } from "#/lib/locale.ts";
import { client, orpc } from "#/lib/orpc.ts";
import { sessionQuery } from "#/lib/session.ts";
import { PictureField } from "./picture-field.tsx";
import { SettingsPage, SettingsSection } from "./settings-page.tsx";

const ROLE_LABEL = {
  owner: m.common_role_owner,
  admin: m.common_role_admin,
  editor: m.common_role_editor,
  viewer: m.common_role_viewer,
} as const;

/** Interface language: stored on the account and in the cookie, applied with a reload. */
function LanguageSection() {
  const [pending, setPending] = useState(false);
  return (
    <SettingsSection title={m.common_language()} description={m.settings_language_hint()}>
      <Select
        aria-label={m.common_language()}
        className="max-w-xs"
        value={getLocale()}
        disabled={pending}
        onValueChange={(locale) => {
          setPending(true);
          changeLocale(locale, { account: true }).catch((failure: Error) => {
            setPending(false);
            toast.add({ title: failure.message, type: "error" });
          });
        }}
        options={locales.map((locale) => ({ value: locale, label: LOCALE_NAMES[locale] }))}
      />
    </SettingsSection>
  );
}

function NotificationsSection() {
  const id = useId();
  const queryClient = useQueryClient();
  const query = orpc.me.notifications.queryOptions();
  const { data } = useQuery(query);
  const save = useMutation({
    mutationFn: (emailNotices: boolean) => client.me.setNotifications({ emailNotices }),
    onMutate: (emailNotices) => {
      const previous = queryClient.getQueryData(query.queryKey);
      queryClient.setQueryData(query.queryKey, (old) => (old ? { ...old, emailNotices } : old));
      return { previous };
    },
    onError: (error, _on, context) => {
      queryClient.setQueryData(query.queryKey, context?.previous);
      toast.add({
        title: m.notifications_setting_toast_not_saved(),
        description: errorMessage(error),
        type: "error",
      });
    },
  });
  return (
    <SettingsSection title={m.notifications_setting_title()}>
      <div className="flex items-start justify-between gap-6">
        <div className="min-w-0">
          <label htmlFor={id} className="text-sm font-medium text-fg">
            {m.notifications_setting_email()}
          </label>
          <p id={`${id}-hint`} className="mt-0.5 text-sm text-muted">
            {m.notifications_setting_email_hint()}
          </p>
        </div>
        <Switch
          id={id}
          aria-describedby={`${id}-hint`}
          checked={data?.emailNotices ?? false}
          disabled={!data}
          onCheckedChange={(on) => save.mutate(on)}
        />
      </div>
    </SettingsSection>
  );
}

export function ProfileSettings() {
  const queryClient = useQueryClient();
  const { data: session } = useSuspenseQuery(sessionQuery);
  const { data: workspace } = useSuspenseQuery(orpc.workspace.get.queryOptions());
  const savedName = session?.user.name ?? "";
  const [name, setName] = useState(savedName);
  const [error, setError] = useState<string | null>(null);
  // Only decides the wording next to the picture; the page does not wait for it.
  const { data: avatar } = useQuery(orpc.me.avatar.queryOptions());
  const image = session?.user.image ?? null;

  async function pictureChanged() {
    // The session cookie caches the user for a minute: read past it so the new picture shows at once.
    await authClient.getSession({ query: { disableCookieCache: true } });
    await queryClient.invalidateQueries();
  }

  const save = useMutation({
    mutationFn: async (next: string) => {
      const { error: failure } = await authClient.updateUser({ name: next });
      if (failure) throw new Error(authErrorMessage(failure, m.settings_profile_error_save()));
    },
    onSuccess: async () => {
      toast.add({ title: m.settings_profile_toast_saved() });
      await queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey });
    },
    onError: (failure) => setError(failure.message),
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) {
      setError(m.settings_profile_error_name());
      return;
    }
    setError(null);
    save.mutate(next);
  }

  return (
    <SettingsPage title={m.settings_nav_profile()}>
      <SettingsSection title={m.settings_profile_details()}>
        <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
          <PictureField
            target="me"
            preview={<Avatar name={name || savedName} src={image} size={56} />}
            // A Microsoft 365 photo is not the person's to remove here: it would come straight back.
            removable={Boolean(image) && avatar?.source !== "microsoft"}
            note={
              avatar?.source === "microsoft"
                ? m.settings_profile_picture_microsoft()
                : avatar?.microsoftLinked
                  ? m.settings_profile_picture_microsoft_hint()
                  : undefined
            }
            onChanged={pictureChanged}
          />
          <p className="text-sm text-muted">
            {m.settings_profile_role_in_workspace({
              role: ROLE_LABEL[workspace.role](),
              workspace: workspace.name,
            })}
          </p>
          <Field label={m.settings_profile_name()} error={error ?? undefined}>
            <Input
              value={name}
              maxLength={80}
              autoComplete="name"
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <Field label={m.settings_profile_email()} description={m.settings_profile_email_hint()}>
            <Input value={session?.user.email ?? ""} readOnly disabled />
          </Field>
          <div>
            <Button variant="primary" type="submit" disabled={save.isPending || name.trim() === savedName}>
              {m.common_save()}
            </Button>
          </div>
        </form>
      </SettingsSection>
      <NotificationsSection />
      <LanguageSection />
    </SettingsPage>
  );
}
