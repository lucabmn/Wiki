import { m } from "@octavo/i18n/messages";
import { Button } from "@octavo/ui/button";
import { Field } from "@octavo/ui/field";
import { Input } from "@octavo/ui/input";
import { Spinner } from "@octavo/ui/spinner";
import { toast } from "@octavo/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { authClient } from "#/lib/auth-client.ts";
import { authErrorMessage } from "./auth-call.ts";
import { FormError } from "./form-bits.tsx";

const toSlug = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);

export function OnboardingForm({ initialName, initialSlug }: { initialName: string; initialSlug: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [name, setName] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [slugTouched, setSlugTouched] = useState(false);
  const [errors, setErrors] = useState<{ name?: string; slug?: string; form?: string }>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { name: name.trim(), slug: toSlug(slug) };
    const found = {
      ...(next.name ? {} : { name: m.auth_onboarding_error_name() }),
      ...(next.slug.length >= 2 ? {} : { slug: m.auth_onboarding_error_slug() }),
    };
    setErrors(found);
    if (Object.keys(found).length) return;
    setPending(true);
    const { error } = await authClient.organization.update({
      data: { name: next.name, slug: next.slug, metadata: {} },
    });
    if (error) {
      setPending(false);
      setErrors(
        /slug/i.test(error.code ?? error.message ?? "")
          ? { slug: m.auth_onboarding_error_slug_taken() }
          : { form: authErrorMessage(error, m.auth_onboarding_error_save()) },
      );
      return;
    }
    await queryClient.invalidateQueries();
    toast.add({ title: m.auth_onboarding_toast_ready() });
    await navigate({ to: "/home" });
  }

  return (
    <form method="post" onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <Field
        label={m.auth_onboarding_name_label()}
        description={m.auth_onboarding_name_hint()}
        error={errors.name}
      >
        <Input
          name="workspace"
          autoComplete="organization"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugTouched) setSlug(toSlug(e.target.value));
          }}
          required
          autoFocus
        />
      </Field>
      <Field
        label={m.auth_onboarding_slug_label()}
        description={m.auth_onboarding_slug_hint()}
        error={errors.slug}
      >
        <Input
          name="slug"
          value={slug}
          spellCheck={false}
          autoCapitalize="none"
          onChange={(e) => {
            setSlugTouched(true);
            setSlug(e.target.value.toLowerCase());
          }}
          onBlur={() => setSlug(toSlug(slug))}
          required
        />
      </Field>
      <FormError>{errors.form}</FormError>
      <Button type="submit" variant="mark" size="lg" disabled={pending} className="w-full">
        {pending ? <Spinner label={m.common_saving()} /> : null}
        {m.auth_onboarding_submit()}
      </Button>
    </form>
  );
}
