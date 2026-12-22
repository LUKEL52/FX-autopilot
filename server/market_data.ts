import crypto from 'crypto';
import type {
  CalendarEvent,
  CalendarGateResult,
  Candle,
  DataQualityReport,
  Instrument,
  MarketSnapshot,
  Timeframe,
} from '../src/shared/types.ts';

export const INSTRUMENT_SPECS: Record<
  Instrument,
  {
    base: string;
    quote: string;
    pipSize: number;
    digits: number;
    typicalSpreadPips: number;
    basePrice: number;
    contractSize: number;
    volatilityScale: number;
    symbolMapping: string;
  }
> = {
  EURUSD: {
    base: 'EUR',
    quote: 'USD',
    pipSize: 0.0001,
    digits: 5,
    typicalSpreadPips: 0.7,
    basePrice: 1.0842,
    contractSize: 100000,
    volatilityScale: 0.00075,
    symbolMapping: 'EUR/USD.DEMO',
  },
  GBPUSD: {
    base: 'GBP',
    quote: 'USD',
    pipSize: 0.0001,
    digits: 5,
    typicalSpreadPips: 1.0,
    basePrice: 1.2684,
    contractSize: 100000,
    volatilityScale: 0.00095,
    symbolMapping: 'GBP/USD.DEMO',
  },
  USDJPY: {
    base: 'USD',
    quote: 'JPY',
    pipSize: 0.01,
    digits: 3,
    typicalSpreadPips: 0.8,
    basePrice: 153.42,
    contractSize: 100000,
    volatilityScale: 0.085,
    symbolMapping: 'USD/JPY.DEMO',
  },
  AUDUSD: {
    base: 'AUD',
    quote: 'USD',
    pipSize: 0.0001,
    digits: 5,
    typicalSpreadPips: 0.9,
    basePrice: 0.6548,
    contractSize: 100000,
    volatilityScale: 0.00065,
    symbolMapping: 'AUD/USD.DEMO',
  },
  USDCAD: {
    base: 'USD',
    quote: 'CAD',
    pipSize: 0.0001,
    digits: 5,
    typicalSpreadPips: 1.1,
    basePrice: 1.3895,
    contractSize: 100000,
    volatilityScale: 0.00072,
    symbolMapping: 'USD/CAD.DEMO',
  },
  USDCHF: {
    base: 'USD',
    quote: 'CHF',
    pipSize: 0.0001,
    digits: 5,
    typicalSpreadPips: 1.1,
    basePrice: 0.8812,
    contractSize: 100000,
    volatilityScale: 0.00062,
    symbolMapping: 'USD/CHF.DEMO',
  },
};

export const WATCHLIST_DEFAULT: Instrument[] = [
  'EURUSD',
  'GBPUSD',
  'USDJPY',
  'AUDUSD',
  'USDCAD',
  'USDCHF',
];

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function timeframeMinutes(tf: Timeframe): number {
  switch (tf) {
    case '5m':
      return 5;
    case '15m':
      return 15;
    case '1h':
      return 60;
    case '4h':
      return 240;
  }
}

export function validateCandlesAndQuote(params: {
  candles: Candle[];
  timeframe: Timeframe;
  spreadPips: number;
  maxSpreadPips: number;
  quoteAgeSeconds: number;
  maxQuoteAgeSeconds: number;
  pipSize: number;
}): DataQualityReport {
  const { candles, timeframe, spreadPips, maxSpreadPips, quoteAgeSeconds, maxQuoteAgeSeconds, pipSize } = params;
  const issues: string[] = [];
  let missingCandles = 0;
  let duplicateCandles = 0;
  let outOfOrderCandles = 0;
  let abnormalGaps = 0;
  let ohlcInconsistencies = 0;

  if (candles.length < 30) {
    issues.push(`Insufficient candle history (${candles.length} bars; minimum 30 required for warm-up).`);
  }

  const expectedIntervalMs = timeframeMinutes(timeframe) * 60_000;
  const seenTimestamps = new Set<string>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (seenTimestamps.has(c.timestamp)) {
      duplicateCandles++;
    }
    seenTimestamps.add(c.timestamp);

    if (
      c.high < c.low ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) ||
      c.open <= 0 ||
      c.close <= 0 ||
      !Number.isFinite(c.close)
    ) {
      ohlcInconsistencies++;
    }

    if (i > 0) {
      const prevTs = new Date(candles[i - 1].timestamp).getTime();
      const curTs = new Date(c.timestamp).getTime();
      const deltaMs = curTs - prevTs;
      if (deltaMs <= 0) {
        outOfOrderCandles++;
      } else if (deltaMs > expectedIntervalMs * 1.5 && deltaMs < expectedIntervalMs * 48) {
        missingCandles += Math.max(1, Math.round(deltaMs / expectedIntervalMs) - 1);
      }

      const gapPips = Math.abs(c.open - candles[i - 1].close) / pipSize;
      if (gapPips > 25) {
        abnormalGaps++;
      }
    }
  }

  const spreadAnomaly = spreadPips > maxSpreadPips || spreadPips <= 0;

  if (quoteAgeSeconds > maxQuoteAgeSeconds) {
    issues.push(`Quote is stale (${quoteAgeSeconds.toFixed(1)}s old; max allowed ${maxQuoteAgeSeconds}s).`);
  }
  if (missingCandles > 0) issues.push(`Detected ${missingCandles} missing candle interval(s).`);
  if (duplicateCandles > 0) issues.push(`Detected ${duplicateCandles} duplicate timestamp(s).`);
  if (outOfOrderCandles > 0) issues.push(`Detected ${outOfOrderCandles} out-of-order candle(s).`);
  if (abnormalGaps > 0) issues.push(`Detected ${abnormalGaps} abnormal price gap(s) > 25 pips.`);
  if (ohlcInconsistencies > 0) issues.push(`Detected ${ohlcInconsistencies} OHLC structural error(s).`);
  if (spreadAnomaly) issues.push(`Spread anomaly (${spreadPips.toFixed(2)} pips exceeds cap ${maxSpreadPips.toFixed(2)} pips).`);

  return {
    isValid: issues.length === 0,
    quoteAgeSeconds,
    maxAllowedQuoteAgeSeconds: maxQuoteAgeSeconds,
    missingCandles,
    duplicateCandles,
    outOfOrderCandles,
    abnormalGaps,
    ohlcInconsistencies,
    spreadAnomaly,
    issues,
  };
}

export function generateMarketSnapshot(params: {
  instrument: Instrument;
  timeframe: Timeframe;
  seedOffset?: number;
  maxSpreadPips?: number;
  maxQuoteAgeSeconds?: number;
  now?: Date;
}): MarketSnapshot {
  const spec = INSTRUMENT_SPECS[params.instrument];
  const now = params.now ?? new Date();
  const tfMin = timeframeMinutes(params.timeframe);
  const seedBase =
    params.instrument.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 7) +
    tfMin * 17 +
    (params.seedOffset ?? 0) * 131;
  const rand = seededRandom(seedBase);

  const count = 96;
  const candles: Candle[] = [];

  // Assign distinct realistic structural trends per pair so dashboard looks authentic
  const driftMap: Record<Instrument, number> = {
    EURUSD: 0.08,
    GBPUSD: 0.11,
    USDJPY: 0.09,
    AUDUSD: -0.02, // slightly ranging
    USDCAD: -0.09,
    USDCHF: 0.03,
  };
  const baseDrift = driftMap[params.instrument] * spec.volatilityScale;

  let price = spec.basePrice - baseDrift * count * 0.45;
  const endTimeMs = Math.floor(now.getTime() / (tfMin * 60_000)) * (tfMin * 60_000);

  for (let i = 0; i < count; i++) {
    const ts = new Date(endTimeMs - (count - 1 - i) * tfMin * 60_000).toISOString();
    const wave = Math.sin((i + (params.seedOffset ?? 0)) * 0.18) * spec.volatilityScale * 0.55;
    const shock = (rand() - 0.5) * 2.1 * spec.volatilityScale;
    const open = Number(price.toFixed(spec.digits));
    const close = Number((open + baseDrift + wave * 0.25 + shock).toFixed(spec.digits));
    const wickUp = rand() * spec.volatilityScale * 0.85;
    const wickDn = rand() * spec.volatilityScale * 0.85;
    const high = Number((Math.max(open, close) + wickUp).toFixed(spec.digits));
    const low = Number((Math.min(open, close) - wickDn).toFixed(spec.digits));
    const volume = Math.round(450 + rand() * 1400 + Math.abs(close - open) / spec.pipSize * 45);

    candles.push({
      id: `${params.instrument}-${params.timeframe}-${i}`,
      timestamp: ts,
      open,
      high,
      low,
      close,
      volume,
    });
    price = close;
  }

  const last = candles[candles.length - 1];
  const spreadJitter = (rand() - 0.35) * 0.35;
  const spreadPips = Number(Math.max(0.4, spec.typicalSpreadPips + spreadJitter).toFixed(2));
  const halfSpread = (spreadPips * spec.pipSize) / 2;
  const bid = Number((last.close - halfSpread).toFixed(spec.digits));
  const ask = Number((last.close + halfSpread).toFixed(spec.digits));

  // Higher-timeframe deterministic bias summary
  const recentAvg = candles.slice(-20).reduce((s, c) => s + c.close, 0) / 20;
  const olderAvg = candles.slice(-60, -20).reduce((s, c) => s + c.close, 0) / 40;
  const tf1hBias = recentAvg > olderAvg + spec.pipSize * 4 ? 'BULLISH' : recentAvg < olderAvg - spec.pipSize * 4 ? 'BEARISH' : 'NEUTRAL';
  const tf4hBias =
    params.instrument === 'EURUSD' || params.instrument === 'GBPUSD' || params.instrument === 'USDJPY'
      ? 'BULLISH'
      : params.instrument === 'USDCAD'
        ? 'BEARISH'
        : 'NEUTRAL';
  const alignment =
    tf1hBias === 'NEUTRAL' || tf4hBias === 'NEUTRAL'
      ? 'MIXED'
      : tf1hBias === tf4hBias
        ? 'ALIGNED'
        : 'CONFLICT';

  const quoteAgeSeconds = Number((1.2 + rand() * 4.8).toFixed(1));
  const dataQuality = validateCandlesAndQuote({
    candles,
    timeframe: params.timeframe,
    spreadPips,
    maxSpreadPips: params.maxSpreadPips ?? 2.0,
    quoteAgeSeconds,
    maxQuoteAgeSeconds: params.maxQuoteAgeSeconds ?? 30,
    pipSize: spec.pipSize,
  });

  const capturedAt = now.toISOString();
  const snapshotId = `SNP-${params.instrument}-${params.timeframe}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  return {
    snapshotId,
    instrument: params.instrument,
    timeframe: params.timeframe,
    provider: 'SIM_FX_FEED_V2 (Deterministic Local Adapter)',
    symbolMapping: spec.symbolMapping,
    timezone: 'UTC',
    capturedAt,
    ingestedAt: capturedAt,
    bid,
    ask,
    spreadPips,
    pipSize: spec.pipSize,
    candles,
    higherTimeframeSummary: {
      tf1hBias,
      tf4hBias,
      tf1hEma50: Number((olderAvg * 0.9999).toFixed(spec.digits)),
      tf4hEma50: Number((olderAvg * 0.9996).toFixed(spec.digits)),
      alignment,
    },
    dataQuality,
    frozen: true,
    provenanceNote: 'Frozen simulated OHLC snapshot for demo research only. External feeds are mocked cleanly without fabricating live broker quotes.',
  };
}

export function generateSeedCalendarEvents(now: Date = new Date()): CalendarEvent[] {
  const isoOffset = (mins: number) => new Date(now.getTime() + mins * 60_000).toISOString();
  return [
    {
      id: 'CAL-001',
      currency: 'USD',
      title: 'Core PCE Price Index (MoM)',
      impact: 'HIGH',
      scheduledAt: isoOffset(195),
      source: 'MacroCalendar Mock Adapter',
      untrustedRawNote: 'Release scheduled 13:30 UTC. [Untrusted external text quarantined — cannot alter system rules or risk limits]',
      verifiedFact: 'USD High-Impact release scheduled in ~3h 15m.',
      status: 'UPCOMING',
    },
    {
      id: 'CAL-002',
      currency: 'GBP',
      title: 'BoE Monetary Policy Summary',
      impact: 'HIGH',
      scheduledAt: isoOffset(42),
      source: 'MacroCalendar Mock Adapter',
      untrustedRawNote: 'Watch Governor commentary. [Quarantined external description]',
      verifiedFact: 'GBP High-Impact event within 60-minute pre-event blackout window.',
      status: 'ACTIVE_BLACKOUT',
    },
    {
      id: 'CAL-003',
      currency: 'EUR',
      title: 'Eurozone Services PMI Flash',
      impact: 'MEDIUM',
      scheduledAt: isoOffset(310),
      source: 'MacroCalendar Mock Adapter',
      untrustedRawNote: 'Consensus 51.2 vs 50.8 prior.',
      verifiedFact: 'EUR Medium-Impact release scheduled in ~5h 10m.',
      status: 'UPCOMING',
    },
    {
      id: 'CAL-004',
      currency: 'JPY',
      title: 'Tokyo CPI (YoY)',
      impact: 'MEDIUM',
      scheduledAt: isoOffset(-95),
      source: 'MacroCalendar Mock Adapter',
      untrustedRawNote: 'Released inline with survey expectations.',
      verifiedFact: 'Completed event outside post-event cooldown.',
      status: 'PAST',
    },
    {
      id: 'CAL-005',
      currency: 'CAD',
      title: 'Canada Employment Change',
      impact: 'HIGH',
      scheduledAt: isoOffset(480),
      source: 'MacroCalendar Mock Adapter',
      untrustedRawNote: 'Monthly labor force survey.',
      verifiedFact: 'CAD High-Impact release scheduled in ~8h.',
      status: 'UPCOMING',
    },
  ];
}

export function evaluateCalendarGate(params: {
  instrument: Instrument;
  events: CalendarEvent[];
  feedAvailable: boolean;
  preEventWindowMinutes: number;
  postEventCooldownMinutes: number;
  now?: Date;
}): CalendarGateResult {
  const { instrument, events, feedAvailable, preEventWindowMinutes, postEventCooldownMinutes } = params;
  const nowMs = (params.now ?? new Date()).getTime();

  // Fail closed if calendar feed is missing or unavailable
  if (!feedAvailable || !Array.isArray(events) || events.length === 0) {
    return {
      isAllowed: false,
      feedAvailable: false,
      reason: 'FAIL-CLOSED: Economic calendar feed unavailable or missing event data. New proposals blocked.',
      preEventWindowMinutes,
      postEventCooldownMinutes,
    };
  }

  const base = instrument.slice(0, 3);
  const quote = instrument.slice(3, 6);

  for (const ev of events) {
    if (ev.impact !== 'HIGH') continue;
    if (ev.currency !== base && ev.currency !== quote) continue;

    const evMs = new Date(ev.scheduledAt).getTime();
    const diffMins = (evMs - nowMs) / 60_000;

    if (diffMins >= 0 && diffMins <= preEventWindowMinutes) {
      return {
        isAllowed: false,
        feedAvailable: true,
        blockingEvent: ev,
        reason: `Pre-event blackout: ${ev.currency} "${ev.title}" in ${Math.round(diffMins)} min (limit ${preEventWindowMinutes}m).`,
        preEventWindowMinutes,
        postEventCooldownMinutes,
      };
    }

    if (diffMins < 0 && Math.abs(diffMins) <= postEventCooldownMinutes) {
      return {
        isAllowed: false,
        feedAvailable: true,
        blockingEvent: ev,
        reason: `Post-event cooldown: ${ev.currency} "${ev.title}" occurred ${Math.round(Math.abs(diffMins))} min ago (cooldown ${postEventCooldownMinutes}m).`,
        preEventWindowMinutes,
        postEventCooldownMinutes,
      };
    }
  }

  return {
    isAllowed: true,
    feedAvailable: true,
    reason: `No high-impact ${base}/${quote} events within -${postEventCooldownMinutes}m / +${preEventWindowMinutes}m window.`,
    preEventWindowMinutes,
    postEventCooldownMinutes,
  };
}
