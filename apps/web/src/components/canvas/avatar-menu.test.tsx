// @vitest-environment jsdom
import { TooltipProvider } from "@bessel/ui/components/tooltip";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AvatarMenu } from "./avatar-menu";

const logOut = vi.hoisted(() => vi.fn());
vi.mock("@/providers/auth", () => ({ logOut }));
vi.mock("@auth0/auth0-react", () => ({
  useAuth0: () => ({
    user: { name: "Alex Berg", email: "alex@example.com" },
    logout: () => {},
  }),
}));

afterEach(cleanup);

function openMenu(props: Parameters<typeof AvatarMenu>[0] = {}) {
  render(
    <TooltipProvider>
      <AvatarMenu {...props} />
    </TooltipProvider>,
  );
  fireEvent.keyDown(screen.getByRole("button", { name: "Alex Berg" }), {
    key: "Enter",
  });
}

describe("AvatarMenu", () => {
  it("opens the ports and the logs on the desktop", () => {
    const onShowPorts = vi.fn();
    const onShowLogs = vi.fn();
    openMenu({ onShowPorts, onShowLogs });

    fireEvent.click(screen.getByRole("menuitem", { name: "Ports in use" }));
    expect(onShowPorts).toHaveBeenCalledOnce();
    expect(onShowLogs).not.toHaveBeenCalled();
  });

  it("has only the account in a browser", () => {
    openMenu();

    expect(screen.queryByRole("menuitem", { name: "Logs" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "Log out" }));
    expect(logOut).toHaveBeenCalledOnce();
  });
});
