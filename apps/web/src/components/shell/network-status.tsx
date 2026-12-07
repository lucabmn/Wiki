import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { errorMessage, isNetworkFailure } from "#/lib/errors.ts";

/**
 * Toasts for connectivity: going offline/online, and requests that failed because the server was unreachable.
 * Mutations without their own error handling get a toast too, so no failure is silent.
 */
export function NetworkStatus() {
  const queryClient = useQueryClient();

  useEffect(() => {
    let offlineToast: string | null = null;
    const onOffline = () => {
      offlineToast = toast.add({
        title: m.shell_offline_toast_title(),
        description: m.shell_offline_toast_body(),
        type: "error",
        timeout: 0,
      });
    };
    const onOnline = () => {
      if (offlineToast) toast.close(offlineToast);
      offlineToast = null;
      toast.add({ title: m.shell_online_toast() });
      void queryClient.invalidateQueries();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    let lastNetworkToast = 0;
    const networkToast = () => {
      if (!navigator.onLine || Date.now() - lastNetworkToast < 5000) return;
      lastNetworkToast = Date.now();
      toast.add({
        title: m.shell_request_failed_toast(),
        description: errorMessage(new TypeError("fetch")),
        type: "error",
      });
    };
    const stopQueries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "error" && isNetworkFailure(event.action.error)) {
        networkToast();
      }
    });
    const stopMutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "error") return;
      const { error } = event.action;
      if (isNetworkFailure(error)) networkToast();
      else if (!event.mutation?.options.onError) {
        toast.add({
          title: m.shell_mutation_failed_toast(),
          description: errorMessage(error),
          type: "error",
        });
      }
    });
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      stopQueries();
      stopMutations();
    };
  }, [queryClient]);

  return null;
}
