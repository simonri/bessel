import type { ListProjectsResponses, ProjectSchema } from "@bessel/client";
import { answer } from "#.storybook/api";
import preview from "#.storybook/preview";
import { WindowManager } from "@/components/canvas/window-manager";
import { NewSessionPage } from "./new-session-page";

const project = (id: string, name: string, path: string): ProjectSchema => ({
  id,
  name,
  path,
  ssh_host: null,
  created_at: new Date("2026-09-01T08:00:00Z"),
  modified_at: null,
});

const meta = preview.meta({
  component: NewSessionPage,
  args: { projectId: null, onCancel: () => {}, onCreated: () => {} },
  decorators: [
    (Story) => (
      <WindowManager>
        <Story />
      </WindowManager>
    ),
  ],
  beforeEach: ({ msw }) =>
    msw.use(
      answer<ListProjectsResponses[200]>("/v1/projects", [
        project("website", "website", "/home/me/website"),
        project(
          "long",
          "a-project-with-quite-a-long-name",
          `/home/me/${"deeply/nested/".repeat(6)}folder`,
        ),
      ]),
    ),
});

export const NoFolder = meta.story({
  play: async ({ canvas }) => {
    await canvas.findByText("website");
  },
});

export const LongProjectName = meta.story({
  args: { projectId: "long" },
  play: async ({ canvas }) => {
    await canvas.findByText(/^Open .* in a-project-with/);
  },
});
