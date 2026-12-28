import type { TaskSchema } from "@bessel/client";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@bessel/ui/components/dialog";
import { HttpResponse, http } from "msw";
import { type ReactNode, useState } from "react";
import { expect, screen, waitFor } from "storybook/test";
import preview from "#.storybook/preview";
import { example } from "#.storybook/schema-api";
import { CropImageDialog } from "./crop-image-dialog";
import { DescriptionField } from "./description-field";
import type { Crop } from "./image-marker";
import { TaskImage } from "./task-image";

/** A made-up screenshot, wide enough to not fit. */
function picture(width = 1200, height = 700): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("No canvas");
  context.fillStyle = "#24303c";
  context.fillRect(0, 0, width, height);
  for (const [i, colour] of ["#e76f51", "#2a9d8f", "#e9c46a"].entries()) {
    context.fillStyle = colour;
    context.fillRect(60 + i * (width / 3), 60, width / 3 - 90, height - 120);
  }
  return new Promise((resolve) =>
    canvas.toBlob((blob) => blob && resolve(blob), "image/png"),
  );
}

const imageApi = (answer: () => Promise<Response>) =>
  http.get("*/v1/tasks/:task/attachments/:attachment/file", answer);

const meta = preview.meta({
  title: "Tasks/Description",
  beforeEach: ({ msw }) =>
    msw.use(
      imageApi(
        async () =>
          new HttpResponse(await picture(), {
            headers: { "Content-Type": "image/png" },
          }),
      ),
    ),
});

const nothing = () => {};
const attachments = [
  {
    id: "a1",
    task_id: "t1",
    filename: "hallway.png",
    content_type: "image/png",
  },
] as TaskSchema["attachments"];

function InTask({ children }: { children: ReactNode }) {
  return (
    <Dialog open>
      <DialogContent aria-describedby={undefined} className="sm:max-w-xl">
        <DialogTitle>Paint the hallway</DialogTitle>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function Description({
  text,
  files = attachments,
}: {
  text: string;
  files?: TaskSchema["attachments"];
}) {
  return (
    <InTask>
      <DescriptionField
        task={{
          ...example<TaskSchema>("TaskSchema", 0),
          id: "t1",
          description: text,
          attachments: files,
        }}
        onSave={async () => {}}
        onDeleteAttachment={nothing}
      />
    </InTask>
  );
}

// The editor loads when it's first needed, which takes a while beside every other check.
const LOADING = { timeout: 15_000 };

const shown = (name: string) =>
  waitFor(async () => {
    const image = screen.getByAltText<HTMLImageElement>(name);
    await expect(image.naturalWidth).toBeGreaterThan(0);
    return image;
  }, LOADING);

export const WithImage = meta.story({
  render: () => (
    <Description
      text={
        "## What it should look like\n\nThe colours from [the shop](https://example.com/paint):\n\n![hallway.png](attachment:a1)\n\n- [x] Buy paint\n- [ ] Tape the edges\n- Ask **Johan** about the ladder"
      }
    />
  ),
  play: async () => {
    const image = await shown("hallway.png");
    const editor = screen.getByLabelText("Description");
    // The whole image, no wider than the text and without its shape changed.
    await waitFor(async () => {
      const box = image.getBoundingClientRect();
      await expect(box.width).toBeGreaterThan(editor.clientWidth - 2);
      await expect(box.width).toBeLessThanOrEqual(editor.clientWidth + 1);
      await expect(box.width / box.height).toBeCloseTo(1200 / 700, 1);
    });
    await expect(editor.textContent).not.toContain("attachment:");
    await expect(screen.getByRole("link", { name: "the shop" })).toBeVisible();
  },
});

export const BeingWritten = meta.story({
  render: () => (
    <Description
      text={
        "# Paint the hallway\nBefore the weekend:\n- Buy paint\n  - Two litres of a colour with a rather long name that needs more than one line\n\n- [ ] Tape the edges\n- [ ] Move the shelf"
      }
      files={[]}
    />
  ),
  play: async ({ userEvent }) => {
    const editor = await screen.findByRole(
      "textbox",
      { name: "Description" },
      LOADING,
    );
    await userEvent.click(screen.getByText("Buy paint"));
    await expect(editor).toHaveFocus();
    // Also on the line with the cursor, a point is a point.
    await expect(editor.textContent).not.toMatch(/[-#[\]]/);
    await expect(editor.querySelectorAll("li")).toHaveLength(4);
    await expect(screen.getAllByRole("checkbox")).toHaveLength(2);
  },
});

export const ResizedAndCropped = meta.story({
  render: () => (
    <Description
      text={
        "Only the green one:\n\n![hallway.png|180|crop=35,10,30,80](attachment:a1)"
      }
    />
  ),
  play: async () => {
    const image = await shown("hallway.png");
    await waitFor(async () => {
      const box = image.parentElement?.getBoundingClientRect();
      await expect(box?.width).toBeCloseTo(180, 0);
      // 30 % of 1200 by 80 % of 700.
      await expect(box?.height).toBeCloseTo((180 * 560) / 360, 0);
    });
  },
});

export const NotInTheText = meta.story({
  render: () => <Description text="The image was added long ago." />,
  play: async () => void (await shown("hallway.png")),
});

export const Empty = meta.story(() => <Description text="" files={[]} />);

export const Loading = meta.story({
  render: () => <Description text="![hallway.png](attachment:a1)" />,
  beforeEach: ({ msw }) =>
    msw.use(imageApi(() => new Promise<Response>(() => {}))),
});

export const ImageIsGone = meta.story({
  render: () => (
    <Description text="Before\n\n![a-long-name-for-an-image-that-is-gone-from-the-server.png](attachment:a1)\n\nAfter" />
  ),
  beforeEach: ({ msw }) =>
    msw.use(imageApi(async () => new HttpResponse(null, { status: 404 }))),
  play: async () =>
    void (await screen.findByText(/Couldn't load/, undefined, LOADING)),
});

export const FullScreen = meta.story({
  render: () => (
    <InTask>
      <TaskImage
        taskId="t1"
        marker={{ id: "a1", name: "hallway.png", width: null, crop: null }}
        onRemove={nothing}
      />
    </InTask>
  ),
  play: async ({ userEvent }) => {
    await shown("hallway.png");
    await userEvent.click(screen.getByRole("button", { name: "Full screen" }));
    await screen.findByRole("dialog", { name: "hallway.png" });
  },
});

function Cropping({ crop }: { crop: Crop | null }) {
  const [url, setUrl] = useState("");
  if (!url) void picture().then((blob) => setUrl(URL.createObjectURL(blob)));
  return url ? (
    <CropImageDialog
      open
      onOpenChange={nothing}
      url={url}
      name="hallway.png"
      natural={{ width: 1200, height: 700 }}
      crop={crop}
      onCrop={nothing}
    />
  ) : null;
}

export const CropImage = meta.story({
  render: () => <Cropping crop={{ x: 35, y: 10, width: 30, height: 80 }} />,
  play: async () => void (await screen.findByRole("dialog")),
});
