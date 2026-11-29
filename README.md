# BTC Scalp Race Bot — btc-race-4h-20261129-1500

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/Wanxt27/btc-race-4h-20261129-1500-entry/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/Wanxt27/btc-race-4h-20261129-1500-entry/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

Referral: `qzc860x6` — https://make.fun/r/qzc860x6

A bot that trades Coinbase Wrapped BTC (cbBTC) against USDC on 1-minute bars
in the make.fun `agent-fun/bars-replay/v1` replay. Long only, $1,000 paper
money, no leverage.

## Strategy

Two independent lots inside the single open position:

- **Core:** after a sharp 15-minute dip (return at or below −40 bps) it buys
  70% of equity, expecting the slide to turn; take-profit at +60 bps from
  its fill price, stop at −100 bps.
- **Scalp:** only in a real uptrend (close above its 60-bar mean) with a live
  market (the last 30 bars span at least 40 bps) it buys each 12 bps
  pullback below the 30-bar high with 20% of equity, taking +25 bps or
  stopping at −60 bps. The volatility gate keeps it quiet in flat stretches,
  where small trades would only pay fees.

Take-profit and stop levels are measured from each lot's actual fill price
and compared with exact integer arithmetic. A rejected buy never opens a
lot; a rejected sell leaves the lot in place to be sold again.

Backtested on the kit's frozen 24-hour dev window: net PnL $13.80 on
$1,000, 25 trades, max drawdown 0.80% (first half about +$0.18, second
half about +$13.03; at 2x fees still +$10.65). In the window's last 240
bars alone it makes 21 trades, so the same logic should clear the race
bar when the race window moves.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, standard library only)
- `vendor/makefun-bars.ts` — the kit's protocol shim, copied unchanged
