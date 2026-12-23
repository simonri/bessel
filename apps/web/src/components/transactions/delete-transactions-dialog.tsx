import { ConfirmDeleteDialog } from "@/components/confirm-delete-dialog";

export function DeleteTransactionsDialog({
  ids,
  onConfirm,
  onClose,
}: {
  /** Null while nothing is about to be deleted. */
  ids: string[] | null;
  onConfirm: (ids: string[]) => void;
  onClose: () => void;
}) {
  const count = ids?.length ?? 0;
  const what = count === 1 ? "transaction" : `${count} transactions`;
  return (
    <ConfirmDeleteDialog
      open={ids !== null}
      onOpenChange={(open) => !open && onClose()}
      title={count === 1 ? "Delete this transaction?" : `Delete ${what}?`}
      description="It can't be undone. Nothing changes at your bank."
      confirmLabel={`Delete ${what}`}
      onConfirm={() => {
        if (ids) onConfirm(ids);
        onClose();
      }}
    />
  );
}
