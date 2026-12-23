import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { Copy, FolderOpen, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function LogsDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [logs, setLogs] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const load = async () => {
    setLoading(true);
    try {
      setLogs(await window.electron!.logs.read());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) load();
  }, [open]);

  useEffect(() => {
    if (scrollRef.current)
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [logs]);

  const copy = async () => {
    await navigator.clipboard.writeText(logs);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="h-[70vh] max-w-3xl gap-0 overflow-hidden p-0"
      >
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-3.5">
          <div>
            <DialogTitle>Logs</DialogTitle>
            <DialogDescription className="mt-0.5">
              Diagnostic log for this app, including the previous session.
            </DialogDescription>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={load}
              disabled={loading}
              title="Refresh"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition-colors hover:bg-white/[0.06] hover:text-normal disabled:opacity-40"
            >
              <RefreshCw
                className={`size-3.5 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={copy}
              disabled={!logs}
              title="Copy to clipboard"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition-colors hover:bg-white/[0.06] hover:text-normal disabled:opacity-40"
            >
              <Copy className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => window.electron!.logs.reveal()}
              title="Reveal log file"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition-colors hover:bg-white/[0.06] hover:text-normal"
            >
              <FolderOpen className="size-3.5" />
            </button>
            <DialogClose
              aria-label="Close"
              title="Close"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-faint transition-colors pointer-fine:hover:bg-white/[0.06] pointer-fine:hover:text-soft"
            >
              <X className="size-3.5" />
            </DialogClose>
          </div>
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto px-5 py-4">
          {logs ? (
            <pre className="whitespace-pre-wrap break-all font-mono text-11 leading-relaxed text-soft">
              {logs}
            </pre>
          ) : (
            <p className="text-13 text-muted">
              {loading ? "Loading…" : "No logs yet."}
            </p>
          )}
        </div>
        {copied && (
          <div className="border-t border-white/[0.07] px-5 py-2 text-11 text-success">
            Copied to clipboard
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
