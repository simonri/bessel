import { useAuth0 } from "@auth0/auth0-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@bessel/ui/components/dropdown-menu";
import { LogOut, Network, ScrollText } from "lucide-react";
import { cn } from "@/lib/utils";
import { logOut } from "@/providers/auth";
import { TOPBAR_ICON_BUTTON } from "./topbar-styles";
import { TopbarTooltip } from "./topbar-tooltip";

/** The account, and what's only needed now and then. */
export function AvatarMenu({
  onShowPorts,
  onShowLogs,
}: {
  onShowPorts?: () => void;
  onShowLogs?: () => void;
}) {
  const { user, logout } = useAuth0();

  const initials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : (user?.email?.[0]?.toUpperCase() ?? "?");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <TopbarTooltip label={user?.name ?? user?.email ?? "Account"}>
          <button
            type="button"
            aria-label={user?.name ?? user?.email ?? "Account"}
            className={cn(TOPBAR_ICON_BUTTON, "rounded-full")}
          >
            {user?.picture ? (
              <img src={user.picture} alt="" className="size-5 rounded-full" />
            ) : (
              <div className="flex size-5 items-center justify-center rounded-full bg-white/10 text-9 font-semibold text-white/70">
                {initials}
              </div>
            )}
          </button>
        </TopbarTooltip>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={8} className="w-56">
        {user && (
          <>
            <div className="px-2 py-1.5">
              <p className="truncate text-13 font-medium text-white/85">
                {user.name}
              </p>
              <p className="truncate text-12 text-white/50">{user.email}</p>
            </div>
            <DropdownMenuSeparator />
          </>
        )}
        {onShowPorts && (
          <DropdownMenuItem onSelect={onShowPorts}>
            <Network />
            Ports in use
          </DropdownMenuItem>
        )}
        {onShowLogs && (
          <DropdownMenuItem onSelect={onShowLogs}>
            <ScrollText />
            Logs
          </DropdownMenuItem>
        )}
        {(onShowPorts || onShowLogs) && <DropdownMenuSeparator />}
        <DropdownMenuItem onSelect={() => logOut(logout)}>
          <LogOut />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
