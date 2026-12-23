// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ remove: vi.fn(), toastError: vi.fn() }));

vi.mock("sonner", () => ({ toast: { error: api.toastError } }));
vi.mock("@/hooks/use-projects", () => ({
  useProjects: () => ({
    data: [
      { id: "p1", name: "Garden", path: "/code/garden", ssh_host: null },
      { id: "p2", name: "Robot", path: "/code/robot", ssh_host: null },
    ],
  }),
}));
vi.mock("@/components/projects/new-project-dialog", () => ({
  NewProjectDialog: () => null,
}));
vi.mock("@bessel/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@bessel/client")>()),
  deleteProjectMutation: () => ({ mutationFn: api.remove }),
}));

const { ProjectsDropdown } = await import("./projects-dropdown");

function openDelete(name: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProjectsDropdown triggerClassName="" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit code folders" }));
  fireEvent.click(screen.getByRole("button", { name: `Delete ${name}` }));
}

beforeEach(() => {
  api.remove.mockReset().mockResolvedValue(undefined);
  api.toastError.mockReset();
});
afterEach(cleanup);

describe("deleting a project", () => {
  it("says what goes with it, and does nothing on a no", () => {
    openDelete("Robot");
    expect(screen.getByText("Delete Robot?")).toBeTruthy();
    expect(screen.getByText(/its tasks are left without one/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText("Delete Robot?")).toBeNull();
    expect(api.remove).not.toHaveBeenCalled();
  });

  it("deletes the one that was picked on a yes", async () => {
    openDelete("Robot");
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledTimes(1));
    expect(api.remove.mock.calls[0][0].path).toEqual({ project_id: "p2" });
  });

  it("says so when it fails", async () => {
    api.remove.mockRejectedValue(new Error("no"));
    openDelete("Garden");
    fireEvent.click(screen.getByRole("button", { name: "Delete project" }));
    await waitFor(() => expect(api.toastError).toHaveBeenCalledTimes(1));
  });
});
