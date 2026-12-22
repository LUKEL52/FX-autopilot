import { canonicalStringify, sha256Hex } from './crypto_audit.ts';
import type {
  Candle,
  FeatureAttribution,
  IndicatorValue,
  MarketRegime,
  MarketSnapshot,
} from '../src/shared/types.ts';

function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function calcRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gains += delta;
    else losses += Math.abs(delta);
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function calcATR(candles: Candle[], period = 14): number {
  if (candles.length < 2) return 0;
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);
  }
  const slice = trs.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
}

function detectSession(isoTs: string): FeatureAttribution['session'] {
  const hour = new Date(isoTs).getUTCHours();
  if (hour >= 13 && hour < 17) return 'LONDON_NY_OVERLAP';
  if (hour >= 8 && hour < 13) return 'LONDON';
  if (hour >= 17 && hour < 21) return 'NEW_YORK';
  if (hour >= 0 && hour < 8) return 'ASIAN';
  return 'OFF_HOURS';
}

function detectCandlePattern(candles: Candle[]): string {
  if (candles.length < 3) return 'Insufficient bars';
  const curr = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const body = Math.abs(curr.close - curr.open);
  const range = Math.max(0.0000001, curr.high - curr.low);
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;

  if (curr.close > curr.open && prev.close < prev.open && curr.close > prev.open && curr.open <= prev.close) {
    return 'Bullish Engulfing';
  }
  if (curr.close < curr.open && prev.close > prev.open && curr.close < prev.open && curr.open >= prev.close) {
    return 'Bearish Engulfing';
  }
  if (lowerWick > body * 2.0 && upperWick < body * 0.8) {
    return 'Lower-Wick Rejection (Pin)';
  }
  if (upperWick > body * 2.0 && lowerWick < body * 0.8) {
    return 'Upper-Wick Rejection (Pin)';
  }
  if (body / range < 0.2) {
    return 'Indecision Doji';
  }
  return curr.close >= curr.open ? 'Bullish Expansion Bar' : 'Bearish Expansion Bar';
}

export function computeFeaturesAndRegime(snapshot: MarketSnapshot, maxSpreadPips = 2.0): FeatureAttribution {
  const { candles, pipSize, instrument, timeframe } = snapshot;
  const closes = candles.map((c) => c.close);
  const digits = pipSize === 0.01 ? 3 : 5;

  const ema20Series = calcEMA(closes, 20);
  const ema50Series = calcEMA(closes, 50);
  const ema200Series = calcEMA(closes, Math.min(200, Math.max(60, closes.length - 1)));
  const ema12Series = calcEMA(closes, 12);
  const ema26Series = calcEMA(closes, 26);

  const macdSeries = ema12Series.map((v, idx) => v - ema26Series[idx]);
  const macdSignalSeries = calcEMA(macdSeries, 9);

  const lastIdx = closes.length - 1;
  const ema20 = Number(ema20Series[lastIdx].toFixed(digits));
  const ema50 = Number(ema50Series[lastIdx].toFixed(digits));
  const ema200 = Number(ema200Series[lastIdx].toFixed(digits));
  const macdLine = Number(((macdSeries[lastIdx] ?? 0) / pipSize).toFixed(2));
  const macdSignal = Number(((macdSignalSeries[lastIdx] ?? 0) / pipSize).toFixed(2));
  const macdHist = Number((macdLine - macdSignal).toFixed(2));
  const rsi14 = calcRSI(closes, 14);
  const atrRaw = calcATR(candles, 14);
  const atrPips = Number((atrRaw / pipSize).toFixed(2));
  const spreadToAtrRatio = atrPips > 0 ? Number((snapshot.spreadPips / atrPips).toFixed(3)) : 1;

  // Deterministic price structure over last 24 bars
  const last12 = candles.slice(-12);
  const prev12 = candles.slice(-24, -12);
  const hi1 = Math.max(...last12.map((c) => c.high));
  const lo1 = Math.min(...last12.map((c) => c.low));
  const hi0 = Math.max(...prev12.map((c) => c.high));
  const lo0 = Math.min(...prev12.map((c) => c.low));

  let priceStructure: FeatureAttribution['priceStructure'] = 'CHOPPY';
  if (hi1 > hi0 && lo1 > lo0) priceStructure = 'HH_HL_UPTREND';
  else if (hi1 < hi0 && lo1 < lo0) priceStructure = 'LH_LL_DOWNTREND';
  else if (hi1 <= hi0 && lo1 >= lo0) priceStructure = 'COMPRESSION_RANGE';

  const session = detectSession(snapshot.capturedAt);
  const candlePattern = detectCandlePattern(candles);
  const emaSeparationPips = Math.abs(ema20 - ema50) / pipSize;
  const trendStrengthRatio = atrPips > 0 ? emaSeparationPips / atrPips : 0;

  // Deterministic regime classification
  let regime: MarketRegime = 'UNCERTAIN';
  let regimeConfidence = 62;
  const regimeFeatures: string[] = [];

  if (session === 'OFF_HOURS' || snapshot.spreadPips > maxSpreadPips * 0.9) {
    regime = 'LOW_LIQUIDITY';
    regimeConfidence = 78;
    regimeFeatures.push(`Session ${session} / spread ${snapshot.spreadPips.toFixed(2)}p elevated`);
  } else if (atrPips > (instrument === 'USDJPY' ? 28 : 22)) {
    regime = 'HIGH_VOLATILITY';
    regimeConfidence = 74;
    regimeFeatures.push(`ATR(14)=${atrPips.toFixed(1)}p exceeds normal volatility band`);
  } else if (trendStrengthRatio >= 0.45 && (priceStructure === 'HH_HL_UPTREND' || priceStructure === 'LH_LL_DOWNTREND')) {
    regime = 'TRENDING';
    regimeConfidence = Math.min(89, Math.round(62 + trendStrengthRatio * 18));
    regimeFeatures.push(`EMA20-50 separation ${emaSeparationPips.toFixed(1)}p (${trendStrengthRatio.toFixed(2)}x ATR)`);
    regimeFeatures.push(`Structure confirmed: ${priceStructure}`);
  } else if (priceStructure === 'COMPRESSION_RANGE' || trendStrengthRatio < 0.25) {
    regime = 'RANGING';
    regimeConfidence = 71;
    regimeFeatures.push(`Compressed structure (${priceStructure}), low EMA separation ${emaSeparationPips.toFixed(1)}p`);
  } else {
    regime = 'UNCERTAIN';
    regimeConfidence = 52;
    regimeFeatures.push('Mixed structure and trend separation — routing defaults to Research Only');
  }

  // Deterministic quantitative filter evaluation
  const filterReasons: string[] = [];
  let score = 50;

  if (snapshot.dataQuality.isValid) {
    score += 15;
    filterReasons.push('Data quality checks passed (OHLC, timestamps, quote freshness)');
  } else {
    score -= 35;
    filterReasons.push(`Data quality failed: ${snapshot.dataQuality.issues[0]}`);
  }

  if (spreadToAtrRatio <= 0.16) {
    score += 10;
    filterReasons.push(`Spread-to-ATR ratio favorable (${(spreadToAtrRatio * 100).toFixed(1)}%)`);
  } else if (spreadToAtrRatio > 0.28) {
    score -= 20;
    filterReasons.push(`Spread-to-ATR ratio excessive (${(spreadToAtrRatio * 100).toFixed(1)}%)`);
  }

  if (snapshot.higherTimeframeSummary.alignment === 'ALIGNED') {
    score += 14;
    filterReasons.push(`HTF 1h/4h aligned (${snapshot.higherTimeframeSummary.tf1hBias})`);
  } else if (snapshot.higherTimeframeSummary.alignment === 'CONFLICT') {
    score -= 15;
    filterReasons.push('HTF 1h/4h directional conflict');
  }

  if (regime === 'TRENDING' && ema20 !== ema50) {
    score += 12;
    filterReasons.push('Trending regime supports breakout/pullback structures');
  } else if (regime === 'LOW_LIQUIDITY' || regime === 'UNCERTAIN') {
    score -= 18;
    filterReasons.push(`Regime ${regime} penalized conservatively`);
  }

  const quantFilterStrength = Math.max(5, Math.min(98, Math.round(score)));
  const filterPassed =
    snapshot.dataQuality.isValid &&
    spreadToAtrRatio <= 0.28 &&
    quantFilterStrength >= 58 &&
    regime !== 'LOW_LIQUIDITY';

  const indicators: IndicatorValue[] = [
    {
      name: 'EMA(20) / EMA(50)',
      value: `${ema20} / ${ema50}`,
      formula: 'EMA_t = Close_t * (2/(n+1)) + EMA_{t-1} * (1 - 2/(n+1))',
      timeframe,
      lookback: '20 / 50 bars',
      warmupBars: 50,
      limitation: 'Lagging average; whipsaws during tight compression ranges.',
      signalContribution: ema20 > ema50 ? 'BULLISH' : ema20 < ema50 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      name: 'RSI(14)',
      value: rsi14.toFixed(1),
      formula: '100 - 100 / (1 + AvgGain(14) / AvgLoss(14))',
      timeframe,
      lookback: '14 bars',
      warmupBars: 15,
      limitation: 'Can remain overbought/oversold during strong macro trends.',
      signalContribution: rsi14 > 55 && rsi14 < 75 ? 'BULLISH' : rsi14 < 45 && rsi14 > 25 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      name: 'ATR(14)',
      value: `${atrPips.toFixed(1)} pips`,
      formula: 'SMA(14) of max(H-L, |H-C_prev|, |L-C_prev|)',
      timeframe,
      lookback: '14 bars',
      warmupBars: 15,
      limitation: 'Non-directional volatility measure; expands abruptly after news.',
      signalContribution: atrPips > 4 ? 'FILTER_PASS' : 'FILTER_BLOCK',
    },
    {
      name: 'MACD Hist (12,26,9)',
      value: `${macdHist >= 0 ? '+' : ''}${macdHist.toFixed(2)} p`,
      formula: '(EMA12 - EMA26) - EMA9(EMA12 - EMA26)',
      timeframe,
      lookback: '26 / 9 bars',
      warmupBars: 35,
      limitation: 'Derived from moving averages; redundant with pure EMA crosses.',
      signalContribution: macdHist > 0 ? 'BULLISH' : macdHist < 0 ? 'BEARISH' : 'NEUTRAL',
    },
    {
      name: 'Spread / ATR Ratio',
      value: `${(spreadToAtrRatio * 100).toFixed(1)}%`,
      formula: 'CurrentSpreadPips / ATR(14)Pips',
      timeframe,
      lookback: 'Snapshot quote',
      warmupBars: 15,
      limitation: 'Broker tick spreads widen rapidly around rollover and releases.',
      signalContribution: spreadToAtrRatio <= 0.28 ? 'FILTER_PASS' : 'FILTER_BLOCK',
    },
    {
      name: 'HTF 1h / 4h Alignment',
      value: `${snapshot.higherTimeframeSummary.tf1hBias} / ${snapshot.higherTimeframeSummary.tf4hBias}`,
      formula: 'EMA50 slope & close location on 1h and 4h context bars',
      timeframe: '1h',
      lookback: '50 bars HTF',
      warmupBars: 50,
      limitation: 'Higher timeframe context lags rapid intraday reversals.',
      signalContribution:
        snapshot.higherTimeframeSummary.alignment === 'ALIGNED'
          ? snapshot.higherTimeframeSummary.tf1hBias === 'BULLISH'
            ? 'BULLISH'
            : 'BEARISH'
          : 'NEUTRAL',
    },
  ];

  const reproducibleHash = sha256Hex(
    canonicalStringify({
      snapshotId: snapshot.snapshotId,
      instrument,
      timeframe,
      ema20,
      ema50,
      ema200,
      rsi14,
      atrPips,
      macdHist,
      priceStructure,
      regime,
      quantFilterStrength,
    })
  );

  return {
    snapshotId: snapshot.snapshotId,
    instrument,
    timeframe,
    regime,
    regimeConfidence,
    regimeFeatures,
    session,
    atrPips,
    spreadToAtrRatio,
    rsi14,
    macdLine,
    macdSignal,
    macdHist,
    ema20,
    ema50,
    ema200,
    priceStructure,
    candlePattern,
    quantFilterStrength,
    filterPassed,
    filterReasons,
    indicators,
    reproducibleHash,
  };
}
