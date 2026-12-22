// @vitest-environment jsdom
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorldClimatePage } from "./world-climate-page";

// Asking whether each of thousands of cells is visible takes most of the time, and all are.
configure({ defaultHidden: true });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 15));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const sweden = () =>
  document.querySelector('path[data-country="Sweden"]') as SVGPathElement;
const countryRows = () =>
  rowHeaders()
    .map((cell) => cell.textContent)
    .filter(Boolean);

const rowHeaders = () => [
  ...document.querySelectorAll<HTMLElement>('th[scope="row"]'),
];
const cityRows = () => rowHeaders().map((cell) => cell.textContent ?? "");

// Rendering every city with all its columns is slow under a parallel run.
describe("WorldClimatePage", { timeout: 60_000 }, () => {
  it("opens on the current month and recolours the map for another month", () => {
    render(<WorldClimatePage />);
    expect(
      screen
        .getByRole("button", { name: "January" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const january = sweden().getAttribute("fill");

    fireEvent.click(screen.getByRole("button", { name: "July" }));

    expect(
      screen.getByRole("button", { name: "July" }).getAttribute("aria-pressed"),
    ).toBe("true");
    expect(sweden().getAttribute("fill")).not.toBe(january);
    expect(screen.getByText(/^Best for you in July: /)).toBeTruthy();
  });

  it("steps through months with the arrow keys, wrapping around the year", () => {
    render(<WorldClimatePage />);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(
      screen
        .getByRole("button", { name: "December" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(
      screen
        .getByRole("button", { name: "February" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("ranks countries warmest first and finds one by a city in it", () => {
    render(<WorldClimatePage />);
    const ranked = countryRows();
    expect(ranked.indexOf("Russia")).toBeGreaterThan(ranked.indexOf("Brazil"));

    fireEvent.change(screen.getByLabelText("Find a country or city"), {
      target: { value: "stockholm" },
    });
    expect(countryRows()).toEqual(["Sweden"]);
  });

  it("lists cities with their sea's temperature and distance for the month", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    fireEvent.change(screen.getByLabelText("Find a country or city"), {
      target: { value: "stockholm" },
    });
    const row = screen.getByRole("rowheader", { name: /Stockholm/ })
      .parentElement as HTMLElement;
    expect(row.textContent).toContain("−3\u00a0°C");
    expect(row.textContent).toContain("3\u00a0°C");
    expect(row.textContent).toContain("On the coast");

    fireEvent.click(screen.getByRole("button", { name: "July" }));
    expect(row.textContent).toContain("16\u00a0°C");
  });

  it("sorts cities by distance to the sea, nearest first, then flips", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    fireEvent.click(screen.getByRole("button", { name: "To the sea" }));
    const nearest = cityRows();
    expect(nearest.at(-1)).toMatch(/Dund-Us/);

    fireEvent.click(screen.getByRole("button", { name: "To the sea" }));
    expect(cityRows()[0]).toMatch(/Dund-Us/);
  });

  it("shows each city's country salary, tap water, HDI, malaria, safety, visa, rent, internet and Airbnb rules", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    const row = (city: RegExp) =>
      screen.getByRole("rowheader", { name: city })
        .parentElement as HTMLElement;
    const search = screen.getByLabelText("Find a country or city");

    fireEvent.change(search, { target: { value: "stockholm" } });
    expect(row(/Stockholm/).textContent).toContain("$2,752");
    expect(row(/Stockholm/).textContent).toContain("Safe");
    expect(row(/Stockholm/).textContent).toContain("Allowed");
    expect(row(/Stockholm/).textContent).toContain("0.959");
    expect(row(/Stockholm/).textContent).toContain("None");
    expect(row(/Stockholm/).textContent).toContain("$2,730");
    expect(row(/Stockholm/).textContent).toContain("303 Mbit/s");

    fireEvent.change(search, { target: { value: "lomé" } });
    expect(row(/Lomé/).textContent).toContain("0.571");
    expect(row(/Lomé/).textContent).toContain("High");
    expect(row(/Lomé/).textContent).toContain("Level 2");
    expect(row(/Lomé/).textContent).toContain("e-Visa");

    fireEvent.change(search, { target: { value: "ho chi minh" } });
    expect(row(/Ho Chi Minh/).textContent).toContain("Visa free");
    expect(row(/Ho Chi Minh/).textContent).toContain("≈ $1,110");

    fireEvent.change(search, { target: { value: "port louis" } });
    expect(row(/Port Louis/).textContent).toContain("Level 2");
    expect(row(/Port Louis/).textContent).toContain("2.3");

    fireEvent.change(search, { target: { value: "san juan" } });
    expect(row(/^San Juan(?! del)/).textContent).toContain("Level 1");

    fireEvent.change(search, { target: { value: "barcelona" } });
    expect(row(/Barcelona/).textContent).toContain("Restricted");

    fireEvent.change(search, { target: { value: "moscow" } });
    expect(row(/Moscow/).textContent).toContain("No data");
    expect(row(/Moscow/).textContent).toContain("Not available");

    fireEvent.change(search, { target: { value: "new delhi" } });
    expect(row(/New Delhi/).textContent).toContain("≈ $152");
    expect(row(/New Delhi/).textContent).toContain("Not safe");
  });

  it("lists travel destinations, not just the biggest cities", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    const search = screen.getByLabelText("Find a country or city");
    const names = () => rowHeaders().map((cell) => cell.textContent);

    fireEvent.change(search, { target: { value: "bali" } });
    expect(names()).toEqual([
      expect.stringMatching(/^Canggu \(Bali\) - Indonesia/),
      expect.stringMatching(/^Ubud \(Bali\) - Indonesia/),
    ]);

    fireEvent.change(search, { target: { value: "phuket" } });
    expect(names()).toEqual([expect.stringMatching(/^Phuket - Thailand/)]);
    const phuket = rowHeaders()[0].parentElement;
    expect(phuket?.textContent).toContain("$64.4B a year");
  });

  it("sorts cities by salary, highest first, with no-data cities last both ways", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    const salaryColumn = screen
      .getAllByRole("columnheader")
      .findIndex((cell) => cell.textContent?.startsWith("Salary"));
    const salaries = () =>
      rowHeaders().map(
        (cell) => cell.parentElement?.children[salaryColumn]?.textContent,
      );

    fireEvent.click(screen.getByRole("button", { name: "Salary" }));
    expect(rowHeaders()[0].textContent).toMatch(/^Bern/);
    expect(salaries().at(-1)).toBe("No data");

    fireEvent.click(screen.getByRole("button", { name: "Salary" }));
    expect(salaries()[0]).not.toBe("No data");
    expect(salaries().at(-1)).toBe("No data");
  });

  it("ranks cities by score for the month, best first, and explains each score", () => {
    render(<WorldClimatePage />);
    fireEvent.click(screen.getByRole("button", { name: "Cities" }));
    const scoreCells = () =>
      rowHeaders().map((cell) =>
        Number(cell.parentElement?.children[1]?.textContent),
      );
    const january = scoreCells();
    expect(january[0]).toBeGreaterThanOrEqual(january[1]);
    expect(january[0]).toBeGreaterThan(january.at(-1) ?? 0);

    const best = rowHeaders()[0].parentElement?.querySelector(
      "[title]",
    ) as HTMLElement;
    expect(best.title).toMatch(
      /^Weather \d+\/40, Sea \d+\/20, Tropics \d+\/10, Cheap \d+\/10, Airbnb \d+\/5, Scene \d+\/10, Tourism \d+\/5(, [A-Za-z ]+ [+-]\d+)*$/,
    );

    expect(screen.getByText(/Best for you in January/).textContent).toContain(
      rowHeaders()[0].textContent?.split(" - ")[0] ?? "",
    );
  });

  it("colours the map by score when asked", () => {
    render(<WorldClimatePage />);
    const brazil = () =>
      document
        .querySelector('path[data-country="Brazil"]')
        ?.getAttribute("fill");
    const byTemperature = brazil();
    fireEvent.click(screen.getByRole("button", { name: "Score" }));
    expect(
      screen
        .getByRole("button", { name: "Score" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(brazil()).not.toBe(byTemperature);
    expect(
      screen.getByRole("img", { name: "World map of city scores" }),
    ).toBeTruthy();
  });
});
