import { describe, expect, it } from "vitest";
import { croppedSize, dragCrop, meaningful, WHOLE } from "./crop";
import { findMarkers, formatMarker, mapMarkers } from "./image-marker";

describe("image markers", () => {
  it("reads the plain ones older versions wrote", () => {
    expect(findMarkers("a ![shot.png](attachment:a1) b")).toEqual([
      { id: "a1", name: "shot.png", width: null, crop: null, from: 2, to: 28 },
    ]);
  });

  it("keeps the width and the crop through writing and reading", () => {
    const marker = {
      id: "a1",
      name: "a|b.png",
      width: 320,
      crop: { x: 10.5, y: 0, width: 50, height: 25 },
    };
    const text = formatMarker(marker);
    expect(text).toBe("![a|b.png|320|crop=10.5,0,50,25](attachment:a1)");
    expect(findMarkers(text)[0]).toMatchObject(marker);
    expect(
      findMarkers(formatMarker({ ...marker, crop: null }))[0],
    ).toMatchObject({ ...marker, crop: null });
  });

  it("leaves a crop outside the image as part of the name", () => {
    const [marker] = findMarkers("![x|crop=80,0,50,50](attachment:a1)");
    expect(marker).toMatchObject({ name: "x|crop=80,0,50,50", crop: null });
  });

  it("writes a name with brackets so it can be read again", () => {
    const text = formatMarker({
      id: "a1",
      name: "shot [1].png",
      width: null,
      crop: null,
    });
    expect(findMarkers(text)).toHaveLength(1);
  });

  it("changes one image and takes out another, and nothing else", () => {
    const text = "one ![a](attachment:1)\ntwo ![b](attachment:2) end";
    expect(
      mapMarkers(text, (m) => (m.id === "1" ? { ...m, id: "9" } : null)),
    ).toBe("one ![a](attachment:9)\ntwo  end");
  });
});

describe("cropping", () => {
  const crop = { x: 20, y: 20, width: 40, height: 40 };

  it("moves only the edges that are dragged", () => {
    expect(dragCrop(crop, "nw", -10, 5)).toEqual({
      x: 10,
      y: 25,
      width: 50,
      height: 35,
    });
    expect(dragCrop(crop, "e", 10, 99)).toEqual({ ...crop, width: 50 });
    expect(dragCrop(crop, "move", 10, -5)).toEqual({ ...crop, x: 30, y: 15 });
  });

  it("stays inside the image and never closes", () => {
    expect(dragCrop(crop, "move", 500, -500)).toEqual({ ...crop, x: 60, y: 0 });
    expect(dragCrop(crop, "se", 500, 500)).toEqual({
      x: 20,
      y: 20,
      width: 80,
      height: 80,
    });
    expect(dragCrop(crop, "w", 500, 0)).toEqual({ ...crop, x: 55, width: 5 });
  });

  it("counts the whole image as no crop", () => {
    expect(meaningful(WHOLE)).toBeNull();
    expect(meaningful(crop)).toBe(crop);
    expect(croppedSize({ width: 1000, height: 500 }, crop)).toEqual({
      width: 400,
      height: 200,
    });
    expect(croppedSize({ width: 1000, height: 500 }, null)).toEqual({
      width: 1000,
      height: 500,
    });
  });
});
