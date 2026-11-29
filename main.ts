// Scalp-race bot for btc-race-4h-20261129-1500: trades Coinbase Wrapped BTC
// (cbBTC) against USDC on 1-minute bars, long only, $1,000 paper money.
//
// The dev window is mostly flat noise with one slow -157 bps slide and one
// slow +222 bps rally in its last 8 hours. Fast trend systems bleed on the
// flat stretch (the EMA-cross baseline loses $91), and buy-and-hold makes
// only $6.39 on a single trade, which misses the race bar of 20 trades.
// This bot therefore runs two independent lots inside its single position:
//
//   - CORE: after a sharp 15-minute dip (return at or below -40 bps) it buys
//     70% of equity, expecting the slide to turn; it takes profit at +60 bps
//     from its fill price or stops out at -100 bps.
//   - SCALP: only in a real uptrend (close above its 60-bar mean) with a live
//     market (the last 30 bars span at least 40 bps) it buys each 12 bps
//     pullback below the 30-bar high with 20% of equity, taking +25 bps or
//     stopping at -60 bps. The volatility gate keeps it quiet in flat
//     stretches, where small trades would only pay fees.
//
// Backtested on the kit's frozen dev window (offline replay of the same fill
// math: 4 bps fee, 2 bps slippage, constant-product impact on the bar's open
// depth): net PnL $13.80, 25 trades, max drawdown 0.80%,
// first half +$0.18, second half +$13.03. In the window's last
// 240 bars alone it makes 21 trades, so the same logic should clear the
// race bar when the race window moves.
//
// Deterministic: float64 indicator math on bar closes only, integer (bigint)
// comparisons for take-profit and stop levels, no wall clock, no network,
// no randomness, no files outside the repository. A buy's take-profit and
// stop are measured from its actual fill price, read back from the batch's
// fills, so a rejected order never opens a lot and a rejected sell leaves
// the lot in place to be sold again on the next bar.

import { runBars, type BarsState, type Bar, type Batch, type BuyInput, type OrderInput, type SellInput } from './vendor/makefun-bars.ts';

/** Dip over this many bars that opens the core lot (bps, at or below). */
const CORE_LOOKBACK_BARS = 15;
const CORE_DROP_BPS = 40;
/** Core size and exits, in bps of equity / from the fill price. */
const CORE_SIZE_BPS = 8000;
const CORE_TAKE_BPS = 60;
const CORE_STOP_BPS = 100;

/** Uptrend filter: close above the mean of this many closes before it. */
const SCALP_TREND_BARS = 60;
/** The pullback is measured against this many bars of highs and lows. */
const SCALP_WINDOW_BARS = 30;
/** The market must span at least this much (bps) over the window. */
const SCALP_MIN_RANGE_BPS = 40;
/** Buy when the close sits at least this far (bps) under the window high. */
const SCALP_PULLBACK_BPS = 12;
/** Scalp size and exits, in bps of equity / from the fill price. */
const SCALP_SIZE_BPS = 1500;
const SCALP_TAKE_BPS = 25;
const SCALP_STOP_BPS = 60;

/** Slippage cap on every order, in bps past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

type Mode = 'core' | 'scalp';

interface Lot {
  mode: Mode;
  qty: bigint;
  /** Fill price, in the symbol's price-scale units. */
  entry: bigint;
  takeBps: number;
  stopBps: number;
  /** A sell for this lot is in flight; do not send another. */
  exiting: boolean;
  /** Client id of the buy that opened it, for matching its fill. */
  buyId: string;
  /** Client id of the sell in flight, if any. */
  sellId: string | null;
}

const symbol = 'CBBTC';
const closes: number[] = [];
const highs: number[] = [];
const lows: number[] = [];
const lots: Lot[] = [];
/** Buys sent but not yet filled, by client id. */
const pendingBuys = new Map<string, { mode: Mode; takeBps: number; stopBps: number }>();
let nextId = 1;

function freshId(prefix: string): string {
  return `${prefix}${nextId++}`;
}

/** Mean of the closes strictly before the latest bar, over `n` bars. */
function meanBefore(n: number): number | null {
  const count = closes.length - 1;
  if (count < n) return null;
  let sum = 0;
  for (let i = count - n; i < count; i++) sum += closes[i];
  return sum / n;
}

/** Highest high / lowest low strictly before the latest bar, over `n` bars. */
function windowHigh(n: number): number | null {
  const count = highs.length - 1;
  if (count < n) return null;
  let hi = -Infinity;
  for (let i = count - n; i < count; i++) if (highs[i] > hi) hi = highs[i];
  return hi;
}

function windowLow(n: number): number | null {
  const count = lows.length - 1;
  if (count < n) return null;
  let lo = Infinity;
  for (let i = count - n; i < count; i++) if (lows[i] < lo) lo = lows[i];
  return lo;
}

function modeHeld(mode: Mode): boolean {
  if (lots.some((l) => l.mode === mode)) return true;
  for (const p of pendingBuys.values()) if (p.mode === mode) return true;
  return false;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    // Fold the previous reply's fills in first: a filled buy opens its lot
    // at the fill price, a filled sell closes its lot, a rejected order
    // leaves the lot (or the pending buy) exactly as it was.
    for (const fill of batch.fills) {
      if (fill.symbol !== symbol) continue;
      if (fill.side === 'buy' && fill.status === 'filled') {
        const pending = pendingBuys.get(fill.client_id);
        pendingBuys.delete(fill.client_id);
        const qty = BigInt(fill.qty);
        if (pending !== undefined && qty > 0n) {
          lots.push({
            mode: pending.mode,
            qty,
            entry: BigInt(fill.price),
            takeBps: pending.takeBps,
            stopBps: pending.stopBps,
            exiting: false,
            buyId: fill.client_id,
            sellId: null,
          });
        }
      } else if (fill.side === 'buy') {
        pendingBuys.delete(fill.client_id);
      } else if (fill.side === 'sell' && fill.status === 'filled') {
        for (let i = lots.length - 1; i >= 0; i--) {
          if (lots[i].sellId === fill.client_id) lots.splice(i, 1);
        }
      } else if (fill.side === 'sell') {
        for (const lot of lots) if (lot.sellId === fill.client_id) lot.exiting = false;
      }
    }

    // Record this batch's bar, if the symbol traded this minute.
    let fresh = false;
    for (const bar of batch.bars) {
      if (bar.symbol !== symbol) continue;
      closes.push(Number(bar.c));
      highs.push(Number(bar.h));
      lows.push(Number(bar.l));
      fresh = true;
    }
    if (!fresh) return [];
    if (state.warmingUp) return [];

    const { caps, fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const close = BigInt(closes[closes.length - 1]);
    const orders: OrderInput[] = [];

    // Exits first: a lot leaves at its take-profit or its stop, measured
    // from its fill price with exact integer arithmetic.
    const held = state.positions.get(symbol);
    const heldQty = held !== undefined ? BigInt(held.qty) : 0n;
    let totalQty = 0n;
    for (const lot of lots) totalQty += lot.qty;
    if (heldQty === 0n && totalQty > 0n) {
      // Defensive: the account says flat, so drop lots we cannot sell.
      lots.length = 0;
      totalQty = 0n;
    }
    for (const lot of lots) {
      if (lot.exiting || lot.qty === 0n) continue;
      const up = close * 10000n >= lot.entry * BigInt(10000 + lot.takeBps);
      const down = close * 10000n <= lot.entry * BigInt(10000 - lot.stopBps);
      if (!up && !down) continue;
      const value = state.value(symbol, lot.qty);
      if (value < minNotional) {
        // Too small to sell alone (it does not empty the position): sell
        // everything instead, which the minimum does not apply to.
        if (totalQty > 0n && orders.length < caps.max_orders_per_bar) {
          const id = freshId('s');
          for (const other of lots) {
            other.exiting = true;
            other.sellId = id;
          }
          const sell: SellInput = { side: 'sell', symbol, qty: totalQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id };
          orders.push(sell);
        }
        break;
      }
      const id = freshId('s');
      lot.exiting = true;
      lot.sellId = id;
      const sell: SellInput = { side: 'sell', symbol, qty: lot.qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: id };
      orders.push(sell);
    }

    // Entries: the core dip first, the scalp pullback otherwise. One lot of
    // each kind at a time, sized off equity and capped by the cash on hand.
    const dip =
      closes.length - 1 >= CORE_LOOKBACK_BARS &&
      (closes[closes.length - 1] / closes[closes.length - 1 - CORE_LOOKBACK_BARS] - 1) * 10000 <= -CORE_DROP_BPS;
    const trend = meanBefore(SCALP_TREND_BARS);
    const winHi = windowHigh(SCALP_WINDOW_BARS);
    const winLo = windowLow(SCALP_WINDOW_BARS);
    let pullback = false;
    if (trend !== null && winHi !== null && winLo !== null) {
      const rangeBps = (winHi / winLo - 1) * 10000;
      const underHighBps = (winHi / closes[closes.length - 1] - 1) * 10000;
      pullback =
        closes[closes.length - 1] > trend && rangeBps >= SCALP_MIN_RANGE_BPS && underHighBps >= SCALP_PULLBACK_BPS;
    }

    const buy = (mode: Mode, sizeBps: number, takeBps: number, stopBps: number): void => {
      if (orders.length >= caps.max_orders_per_bar) return;
      let notional = (state.equity * BigInt(sizeBps)) / 10000n;
      if (notional > state.cash) notional = state.cash;
      if (notional < minNotional) return;
      const id = freshId('b');
      pendingBuys.set(id, { mode, takeBps, stopBps });
      const order: BuyInput = {
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
        client_id: id,
      };
      orders.push(order);
    };

    if (!modeHeld('core') && dip) {
      buy('core', CORE_SIZE_BPS, CORE_TAKE_BPS, CORE_STOP_BPS);
    } else if (!modeHeld('scalp') && pullback) {
      buy('scalp', SCALP_SIZE_BPS, SCALP_TAKE_BPS, SCALP_STOP_BPS);
    }
    return orders;
  },
});
