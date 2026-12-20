import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { useState } from "react";
import { PrimaryButton, QuietButton, TextInput } from "@/components/ui-kit";

/** `parent` is the folder to create in, "" for the vault itself, null when closed. */
export function NewFolderDialog({
  parent,
  onClose,
  onCreate,
}: {
  parent: string | null;
  onClose: () => void;
  onCreate: (rel: string) => void;
}) {
  const [name, setName] = useState("");
  // Keeps saying where while the dialog fades out.
  const [shown, setShown] = useState(parent);
  if (parent !== null && parent !== shown) setShown(parent);
  const close = () => {
    setName("");
    onClose();
  };
  const trimmed = name.trim();

  return (
    <Dialog open={parent !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>New folder</DialogTitle>
          <DialogDescription>
            {shown ? `In ${shown}` : "At the top of the vault"}
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            onCreate(parent ? `${parent}/${trimmed}` : trimmed);
            close();
          }}
        >
          <TextInput
            autoFocus
            aria-label="Folder name"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <DialogFooter>
            <QuietButton size="default" onClick={close}>
              Cancel
            </QuietButton>
            <PrimaryButton type="submit" disabled={!trimmed}>
              Create folder
            </PrimaryButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
