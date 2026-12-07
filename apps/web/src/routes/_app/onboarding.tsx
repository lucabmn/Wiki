import { m } from "@octavo/i18n/messages";
import { createFileRoute, redirect } from "@tanstack/react-router";
import { getOnboardingState } from "#/features/auth/auth-server.ts";
import { OnboardingForm } from "#/features/auth/onboarding-form.tsx";
import { pageTitle } from "#/lib/format.ts";

export const Route = createFileRoute("/_app/onboarding")({
  loader: async () => {
    const state = await getOnboardingState();
    if (!state.pending) throw redirect({ to: "/home" });
    return state;
  },
  head: () => ({ meta: [{ title: pageTitle(m.auth_onboarding_meta_title()) }] }),
  component: OnboardingPage,
});

function OnboardingPage() {
  const state = Route.useLoaderData();
  return (
    <div className="flex min-h-full items-center justify-center px-6 py-16">
      <div className="w-full max-w-[26rem]">
        <h1 className="font-display text-4xl leading-[1.05] tracking-[-0.03em] text-fg">
          {m.auth_onboarding_title()}
        </h1>
        <div className="mt-8">
          {/* While onboarding is pending the workspace carries a generated name: the owner starts empty. */}
          <OnboardingForm
            initialName={state.pending ? "" : state.name}
            initialSlug={state.pending ? "" : state.slug}
          />
        </div>
      </div>
    </div>
  );
}
