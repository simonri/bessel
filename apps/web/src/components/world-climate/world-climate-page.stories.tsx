import preview from "#.storybook/preview";
import { WorldClimatePage } from "./world-climate-page";

const meta = preview.meta({ component: WorldClimatePage });

export const Countries = meta.story();

export const Cities = meta.story({
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByText("Cities"));
  },
});
