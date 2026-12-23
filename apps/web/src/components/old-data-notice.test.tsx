// @vitest-environment jsdom
import { listTasksQueryKey } from "@bessel/client";
import {
  onlineManager,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { client } from "@/lib/client";
import { makeQueryClient } from "@/providers/react-query";
import { OldDataNotice } from "./old-data-notice";

const TASKS = listTasksQueryKey({ client });

let server: () => Promise<string>;

function Tasks() {
  const { data } = useQuery({
    queryKey: TASKS,
    queryFn: () => server(),
    retry: false,
  });
  return <p>{data}</p>;
}

function open(kept?: string) {
  const queryClient = makeQueryClient();
  const at = new Date();
  at.setHours(0, 5, 0, 0);
  if (kept) queryClient.setQueryData(TASKS, kept, { updatedAt: at.getTime() });
  render(
    <QueryClientProvider client={queryClient}>
      <OldDataNotice />
      <Tasks />
    </QueryClientProvider>,
  );
}

const refuse = () => Promise.reject(new Error("Couldn't reach the server"));

afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
});

it("says from when the page is once the latest can't be fetched, until it can", async () => {
  server = refuse;
  open("kept tasks");

  expect((await screen.findByRole("status")).textContent).toContain(
    "This is from 00:05.",
  );
  expect(screen.getByText("kept tasks")).toBeTruthy();

  server = async () => "new tasks";
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));

  await screen.findByText("new tasks");
  await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
});

it("says so without a connection", async () => {
  onlineManager.setOnline(false);
  server = async () => "never asked";
  open("kept tasks");
  expect(await screen.findByRole("status")).toBeTruthy();
});

it("stays quiet when the answer comes, and when there is nothing old to show", async () => {
  server = async () => "new tasks";
  open("kept tasks");
  await screen.findByText("new tasks");
  expect(screen.queryByRole("status")).toBeNull();
  cleanup();

  let failed = false;
  server = async () => {
    failed = true;
    return refuse();
  };
  open();
  await waitFor(() => expect(failed).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.queryByRole("status")).toBeNull();
});
