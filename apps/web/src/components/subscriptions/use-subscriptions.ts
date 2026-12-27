import {
  listRecurringPaymentsQueryKey,
  listSubscriptionsOptions,
  listSubscriptionsQueryKey,
  removeSubscriptionMutation,
  restoreSubscriptionMutation,
  type SubscriptionSchema,
  type SubscriptionUpdate,
  undoSubscriptionChangeMutation,
  updateSubscriptionMutation,
} from "@bessel/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorDetail } from "@/lib/api-error";
import { client } from "@/lib/client";

export function useSubscriptions() {
  return useQuery(listSubscriptionsOptions({ client }));
}

/** A subscription says which detected payments are its own, so both lists are read again. */
export function useRefreshSubscriptions() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      [
        listSubscriptionsQueryKey({ client }),
        listRecurringPaymentsQueryKey({ client }),
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    );
}

const failed = (error: unknown) =>
  void toast.error(errorDetail(error, "Couldn't save it"));

export function useChangeSubscription() {
  const refresh = useRefreshSubscriptions();
  const undo = useMutation({
    ...undoSubscriptionChangeMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const update = useMutation({
    ...updateSubscriptionMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const restore = useMutation({
    ...restoreSubscriptionMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const remove = useMutation({
    ...removeSubscriptionMutation({ client }),
    onSuccess: refresh,
    onError: failed,
  });
  const pathTo = (item: SubscriptionSchema) => ({ subscription_id: item.id });
  /** Tells the user even when the dialog it was pressed in has closed since. */
  const told = (saving: Promise<unknown>, tell: () => void) =>
    void saving.then(tell, () => {});
  return {
    pending: undo.isPending || update.isPending || remove.isPending,
    undo: (item: SubscriptionSchema) => undo.mutate({ path: pathTo(item) }),
    /** `done` is what to tell the user once it's saved. */
    update: (
      item: SubscriptionSchema,
      body: SubscriptionUpdate,
      done: string,
    ) =>
      told(update.mutateAsync({ path: pathTo(item), body }), () =>
        toast.success(done),
      ),
    remove: (item: SubscriptionSchema) =>
      told(remove.mutateAsync({ path: pathTo(item) }), () =>
        toast.success(`${item.name} is off the list`, {
          action: {
            label: "Undo",
            onClick: () => restore.mutate({ path: pathTo(item) }),
          },
        }),
      ),
  };
}
