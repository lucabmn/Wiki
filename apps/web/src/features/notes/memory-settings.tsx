import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { client, orpc } from "#/lib/orpc.ts";

export type MemorySettings = Awaited<ReturnType<typeof client.notes.settings>>;
export type MemorySettingsPatch = Parameters<typeof client.notes.updateSettings>[0];

export const memorySettingsQuery = orpc.notes.settings.queryOptions();

/** What a patch changes in the settings as shown, before the server answers. */
function applied(settings: MemorySettings, patch: MemorySettingsPatch): MemorySettings {
  const next = { ...settings };
  if (patch.aiMemoryEnabled !== undefined) {
    next.aiMemoryEnabled = patch.aiMemoryEnabled;
    next.choice = patch.aiMemoryEnabled ? "on" : "off";
  }
  if (patch.retentionMonths !== undefined) {
    next.retentionMonths = patch.retentionMonths;
    const cap = settings.workspaceRetentionMaxMonths;
    next.effectiveRetentionMonths =
      patch.retentionMonths === null
        ? cap
        : cap === null
          ? patch.retentionMonths
          : Math.min(cap, patch.retentionMonths);
  }
  if (patch.notices !== undefined) next.notices = patch.notices;
  return next;
}

/** The person's own AI memory settings, saved as soon as they change. */
export function useMemorySettings() {
  const queryClient = useQueryClient();
  const query = useQuery(memorySettingsQuery);
  const key = memorySettingsQuery.queryKey;
  const update = useMutation({
    mutationFn: (patch: MemorySettingsPatch) => client.notes.updateSettings(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<MemorySettings>(key);
      queryClient.setQueryData<MemorySettings>(key, (s) => (s ? applied(s, patch) : s));
      return { previous };
    },
    onSuccess: (settings, patch) => {
      queryClient.setQueryData(key, settings);
      if (patch.aiMemoryEnabled !== undefined) {
        toast.add(
          settings.aiMemoryEnabled
            ? { title: "AI memory on" }
            : { title: "AI memory off", description: "Your AI cannot see or add entries." },
        );
      }
    },
    onError: (error, _value, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      toast.add({ title: "Setting not saved", description: errorMessage(error), type: "error" });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: orpc.integration.status.key() });
      // What AI clients see depends on the switch.
      void queryClient.resetQueries({ queryKey: orpc.notes.memoryIndex.key() });
    },
  });
  const settings = query.data;
  return {
    settings,
    /** Workspace and person both allow it. */
    active: Boolean(settings?.aiMemoryEnabled && settings.workspaceAiMemoryEnabled),
    /** Not decided yet while memory is off for them: show the opt-in. */
    undecided: Boolean(
      settings &&
      settings.choice === "undecided" &&
      settings.workspaceAiMemoryEnabled &&
      !settings.aiMemoryEnabled,
    ),
    pending: update.isPending,
    setEnabled: (value: boolean) => update.mutate({ aiMemoryEnabled: value }),
    update: (patch: MemorySettingsPatch) => update.mutate(patch),
  };
}
