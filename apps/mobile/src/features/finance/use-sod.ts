import { useAuthStore } from "@/stores/auth-store";

/**
 * Segregation-of-duties context for finance actions, as on Web: the requester
 * may not approve or pay their own request, except an Owner. The API enforces
 * the rule; this only hides actions that would be refused.
 */
export function useRequesterCheck() {
  const currentUserId = useAuthStore((state) => state.currentUser?.id ?? null);
  const isOwner = useAuthStore((state) => state.roles.includes("Owner"));
  return (requestedById: string | null | undefined) =>
    !isOwner && Boolean(currentUserId) && requestedById === currentUserId;
}
