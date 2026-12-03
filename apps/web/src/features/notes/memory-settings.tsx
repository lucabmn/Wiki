import { toast } from "@octavo/ui/toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage } from "#/components/shell/network-status.tsx";
import { client, orpc } from "#/lib/orpc.ts";

type Settings = Awaited<ReturnType<typeof client.notes.settings>>;

export const memorySettingsQuery = orpc.notes.settings.queryOptions();

/** The person's own AI memory switch, saved as soon as it flips. */
export function useMemorySettings() {
  const queryClient = useQueryClient();
  const query = useQuery(memorySettingsQuery);
  const key = memorySettingsQuery.queryKey;
  const update = useMutation({
    mutationFn: (aiMemoryEnabled: boolean) => client.notes.updateSettings({ aiMemoryEnabled }),
    onMutate: async (aiMemoryEnabled) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Settings>(key);
      queryClient.setQueryData<Settings>(key, (s) => (s ? { ...s, aiMemoryEnabled } : s));
      return { previous };
    },
    onSuccess: (settings) => {
      queryClient.setQueryData(key, settings);
      toast.add({ title: settings.aiMemoryEnabled ? "AI memory on" : "AI memory off" });
    },
    onError: (error, _value, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      toast.add({ title: "Setting not saved", description: errorMessage(error), type: "error" });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: orpc.integration.status.key() }),
  });
  return {
    settings: query.data,
    /** Workspace and person both allow it. */
    active: Boolean(query.data?.aiMemoryEnabled && query.data.workspaceAiMemoryEnabled),
    setEnabled: (value: boolean) => update.mutate(value),
  };
}
