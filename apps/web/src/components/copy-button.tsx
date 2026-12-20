import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { SoftButton } from "@/components/ui-kit";

export function CopyButton({
  text,
  label,
  ariaLabel,
}: {
  /** Undefined while it's still loading, which disables the button. */
  text: string | undefined;
  label: string;
  ariaLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <SoftButton
      aria-label={ariaLabel}
      disabled={!text}
      onClick={() => {
        if (!text) return;
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : label}
    </SoftButton>
  );
}
