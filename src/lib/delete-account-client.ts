import { store } from "@/lib/client-store";
import { clearClientUserData } from "@/lib/clear-user-data";

/**
 * Permanently deletes the signed-in user's account (DELETE /api/auth/delete-account) and clears local data.
 * The caller then sends the browser to /account-deleted. Throws with the server's message on failure.
 */
export async function deleteMyAccount(): Promise<void> {
  const res = await fetch("/api/auth/delete-account", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to delete account");
  store.wipeAllData();
  await clearClientUserData();
}
