import { toast } from "@octavo/ui/toast";
import { ORPCError } from "@orpc/client";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

const isNetworkFailure = (error: unknown) =>
  !(error instanceof ORPCError) && error instanceof TypeError && /fetch|network/i.test(error.message);

/** User-facing message for any failed request, safe to show in a toast. */
export function errorMessage(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (isNetworkFailure(error)) return "Octavo could not be reached. Check your connection.";
  if (error instanceof ORPCError && error.message) return error.message;
  return fallback;
}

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
        title: "You are offline",
        description: "Changes cannot be saved until you reconnect.",
        type: "error",
        timeout: 0,
      });
    };
    const onOnline = () => {
      if (offlineToast) toast.close(offlineToast);
      offlineToast = null;
      toast.add({ title: "Back online" });
      void queryClient.invalidateQueries();
    };
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);

    let lastNetworkToast = 0;
    const networkToast = () => {
      if (!navigator.onLine || Date.now() - lastNetworkToast < 5000) return;
      lastNetworkToast = Date.now();
      toast.add({
        title: "Request failed",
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
        toast.add({ title: "That did not work", description: errorMessage(error), type: "error" });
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
