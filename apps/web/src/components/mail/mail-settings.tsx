import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from "@bessel/ui/components/dropdown-menu";
import { useMailPictures } from "./use-mail";

/** What is seldom changed, at the end of a menu. */
export function MailSettingsItems({ onConnect }: { onConnect: () => void }) {
  const { always, setAlways } = useMailPictures();
  return (
    <>
      <DropdownMenuCheckboxItem checked={always} onCheckedChange={setAlways}>
        Always show pictures from the web
      </DropdownMenuCheckboxItem>
      <DropdownMenuItem onClick={onConnect}>
        Connect another account
      </DropdownMenuItem>
    </>
  );
}
