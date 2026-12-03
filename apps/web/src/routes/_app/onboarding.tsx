import { createFileRoute, redirect } from "@tanstack/react-router";
import { getOnboardingState } from "#/features/auth/auth-server.ts";
import { OnboardingForm } from "#/features/auth/onboarding-form.tsx";

export const Route = createFileRoute("/_app/onboarding")({
  loader: async () => {
    const state = await getOnboardingState();
    if (!state.pending) throw redirect({ to: "/home" });
    return state;
  },
  head: () => ({ meta: [{ title: "Set up your workspace · Octavo" }] }),
  component: OnboardingPage,
});

function OnboardingPage() {
  const state = Route.useLoaderData();
  return (
    <div className="flex min-h-full items-center justify-center px-6 py-16">
      <div className="w-full max-w-[26rem]">
        <h1 className="font-display text-4xl leading-[1.05] tracking-[-0.03em] text-fg">
          Name your workspace.
        </h1>
        <div className="mt-8">
          <OnboardingForm
            initialName={state.name.endsWith("'s workspace") ? "" : state.name}
            initialSlug={state.name.endsWith("'s workspace") ? "" : state.slug}
          />
        </div>
      </div>
    </div>
  );
}
