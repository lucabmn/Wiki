import { m } from "@octavo/i18n/messages";
import { toast } from "@octavo/ui/toast";

/** Copies text and says so. */
export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.add({ title: done });
  } catch {
    toast.add({
      type: "error",
      title: m.page_toast_copy_failed_title(),
      description: m.page_toast_copy_failed_body(),
    });
  }
}
