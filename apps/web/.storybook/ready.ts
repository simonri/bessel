import { waitFor } from "storybook/test";

export const PAGE_LOADING = "Loading the page";

/** The page's code is here, its answers have come, and so has what those asked for in turn. */
export async function pageIsReady() {
  await waitFor(
    () => {
      if (document.body.innerText.includes(PAGE_LOADING)) {
        throw new Error("The page never loaded");
      }
    },
    { timeout: 20_000 },
  );
  await new Promise((done) => setTimeout(done, 400));
}
