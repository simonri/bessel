import preview from "#.storybook/preview";

/** Proof that the check on every story still works: each of these must be caught where it sticks out. */
const meta = preview.meta({ title: "Checks/Overflow" });

export const TooWide = meta.story({
  parameters: { sticksOutBelow: 500 },
  render: () => <div style={{ width: 500 }}>Wider than a phone</div>,
});

export const LongWord = meta.story({
  parameters: { sticksOutBelow: 500 },
  render: () => (
    <p className="wrap-normal" style={{ width: 200 }}>
      {"unbroken".repeat(9)}
    </p>
  ),
});

export const WordInDialog = meta.story({
  parameters: { sticksOutBelow: 5000 },
  render: () => (
    <div role="dialog" aria-label="Narrow" className="w-60 overflow-y-auto">
      <p style={{ width: 300 }}>Wider than the dialog</p>
    </div>
  ),
});

export const CutOffWord = meta.story({
  parameters: { sticksOutBelow: 5000 },
  render: () => (
    <div className="w-20 overflow-hidden whitespace-nowrap">
      Longer than the box it is in
    </div>
  ),
});

export const Squashed = meta.story({
  parameters: { sticksOutBelow: 5000 },
  render: () => <div className="w-6 truncate">Nearly all of it is gone</div>,
});

export const Truncated = meta.story({
  render: () => (
    <div className="w-20 truncate">Longer than the box it is in</div>
  ),
});

export const Scrollable = meta.story({
  render: () => (
    <div className="overflow-x-auto">
      <div style={{ width: 2000 }}>Wide, but it scrolls</div>
    </div>
  ),
});
