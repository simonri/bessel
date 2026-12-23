import { Wallet } from "lucide-react";
import preview from "#.storybook/preview";
import type { Position } from "@/lib/hyperliquid";
import { PositionsList } from "./positions-list";
import { SpotList } from "./spot-list";
import { StatCard } from "./stat-card";

const meta = preview.meta({ title: "Components/Hyperliquid" });

const position = (coin: string, size: number, pnl: number): Position => ({
  coin,
  size,
  entryPrice: 100,
  value: Math.abs(size) * 100,
  unrealizedPnl: pnl,
  returnOnEquity: pnl / 1000,
  liquidationPrice: size > 0 ? 60 : null,
  leverage: 5,
  leverageType: "cross",
});

const perp = (positions: Position[]) => ({
  accountValue: 5000,
  withdrawable: 1200,
  marginUsed: 800,
  positions,
});

export const Figures = meta.story({
  render: () => (
    <div className="grid grid-cols-2 gap-3">
      <StatCard
        icon={Wallet}
        hue={305}
        label="Account value"
        value="$5,000"
        detail="This account"
      />
      <StatCard
        icon={Wallet}
        hue={160}
        label="A label that is much longer than its card"
        value="$123,456,789.12"
      />
    </div>
  ),
});

export const Positions = meta.story({
  render: () => (
    <PositionsList
      perp={perp([position("AAA", 12, 240), position("LONGCOIN", -3, -80)])}
      marks={{ AAA: 120 }}
    />
  ),
});

export const NoPositions = meta.story({
  render: () => <PositionsList perp={perp([])} marks={{}} />,
});

export const LoadingPositions = meta.story({
  render: () => <PositionsList perp={undefined} marks={{}} />,
});

export const Spot = meta.story({
  render: () => (
    <SpotList
      spot={[
        { coin: "USDC", total: 900, hold: 100 },
        { coin: "AAA", total: 3, hold: 0 },
      ]}
      mids={{ AAA: 120 }}
    />
  ),
});

export const NoSpot = meta.story({
  render: () => <SpotList spot={[]} mids={{}} />,
});
