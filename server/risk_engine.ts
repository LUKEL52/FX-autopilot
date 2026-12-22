import { INSTRUMENT_SPECS } from './market_data.ts';
import type {
  CalendarGateResult,
  CurrencyExposureItem,
  DemoAccount,
  DemoPosition,
  Instrument,
  KillSwitchState,
  MarketSnapshot,
  RiskCheckItem,
  RiskConfig,
  RiskEvaluation,
} from '../src/shared/types.ts';

/**
 * Simplified conservative USD FX pip value per standard lot (100,000 units).
 * Deterministic and independent of any LLM output.
 */
export function getPipValuePerLotUsd(instrument: Instrument, currentPrice: number): number {
  const spec = INSTRUMENT_SPECS[instrument];
  if (spec.quote === 'USD') {
    return 10.0; // $10 per pip per 100,000 units
  }
  if (spec.base === 'USD') {
    // e.g. USDJPY: (0.01 / 153.4) * 100000 ≈ $6.52 per pip
    return Number(((spec.pipSize / Math.max(0.0001, currentPrice)) * spec.contractSize).toFixed(4));
  }
  return 10.0;
}

export function calculateCurrencyExposure(params: {
  openPositions: DemoPosition[];
  pendingApproved?: Array<{ instrument: Instrument; direction: 'BUY' | 'SELL'; units: number; price: number }>;
  equityUsd: number;
  maxCurrencyConcentrationPct: number;
}): { items: CurrencyExposureItem[]; correlationWarning: string | null } {
  const map = new Map<string, { longUsd: number; shortUsd: number }>();
  const ensure = (ccy: string) => {
    if (!map.has(ccy)) map.set(ccy, { longUsd: 0, shortUsd: 0 });
    return map.get(ccy)!;
  };

  const apply = (instrument: Instrument, direction: 'BUY' | 'SELL', units: number, price: number) => {
    const spec = INSTRUMENT_SPECS[instrument];
    const notionalUsd = spec.base === 'USD' ? units : units * price;
    const baseEntry = ensure(spec.base);
    const quoteEntry = ensure(spec.quote);
    if (direction === 'BUY') {
      baseEntry.longUsd += notionalUsd;
      quoteEntry.shortUsd += notionalUsd;
    } else {
      baseEntry.shortUsd += notionalUsd;
      quoteEntry.longUsd += notionalUsd;
    }
  };

  for (const pos of params.openPositions) {
    if (pos.status !== 'OPEN') continue;
    apply(pos.instrument, pos.direction, pos.units, pos.currentPrice);
  }

  for (const pend of params.pendingApproved ?? []) {
    apply(pend.instrument, pend.direction, pend.units, pend.price);
  }

  const equity = Math.max(1, params.equityUsd);
  const items: CurrencyExposureItem[] = [];
  let correlationWarning: string | null = null;

  for (const [currency, vals] of map.entries()) {
    const netExposureUsd = Math.round(vals.longUsd - vals.shortUsd);
    const pctOfEquity = Number(((Math.abs(netExposureUsd) / equity) * 100).toFixed(1));
    let status: CurrencyExposureItem['status'] = 'OK';
    if (pctOfEquity >= params.maxCurrencyConcentrationPct) {
      status = 'BLOCK';
      correlationWarning = `${currency} net concentration (${pctOfEquity}%) exceeds cap (${params.maxCurrencyConcentrationPct}%).`;
    } else if (pctOfEquity >= params.maxCurrencyConcentrationPct * 0.7) {
      status = 'WARN';
      if (!correlationWarning) {
        correlationWarning = `Elevated correlated ${currency} exposure (${pctOfEquity}% of equity).`;
      }
    }
    items.push({
      currency,
      netExposureUsd,
      longUsd: Math.round(vals.longUsd),
      shortUsd: Math.round(vals.shortUsd),
      pctOfEquity,
      status,
    });
  }

  items.sort((a, b) => b.pctOfEquity - a.pctOfEquity);
  return { items, correlationWarning };
}

/**
 * Independent Deterministic Portfolio Risk Engine.
 * AI models, UI toggles, administrators, or fallback paths MUST NOT bypass hard limits.
 * Fail-closed: any missing, stale, or invalid input produces a VETO.
 */
export function evaluateDeterministicRisk(params: {
  instrument: Instrument;
  direction: 'BUY' | 'SELL' | 'NO_TRADE';
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  snapshot: MarketSnapshot;
  calendarGate: CalendarGateResult;
  account: DemoAccount;
  openPositions: DemoPosition[];
  config: RiskConfig;
  killSwitch: KillSwitchState;
  engineAvailable?: boolean;
  requestedRiskPctOverride?: number;
  now?: Date;
}): RiskEvaluation {
  const evaluatedAt = (params.now ?? new Date()).toISOString();
  const {
    instrument,
    direction,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    snapshot,
    calendarGate,
    account,
    openPositions,
    config,
    killSwitch,
  } = params;

  const spec = INSTRUMENT_SPECS[instrument];
  const activePositions = openPositions.filter((p) => p.status === 'OPEN');

  // Fail closed if risk engine explicitly flagged unavailable
  if (params.engineAvailable === false) {
    return {
      approved: false,
      engineStatus: 'UNAVAILABLE',
      positionSizeUnits: 0,
      positionSizeLots: 0,
      cashRiskUsd: 0,
      riskPctOfEquity: 0,
      hardMaxRiskPct: Math.min(1.0, config.hardMaxRiskPerTradePct),
      dynamicDailyBudgetRemainingUsd: 0,
      dynamicDailyBudgetCapUsd: 0,
      riskRewardRatio: 0,
      stopDistancePips: 0,
      takeProfitPips: 0,
      pipValuePerLotUsd: 0,
      estimatedMarginUsd: 0,
      effectiveLeverage: 0,
      checks: [
        {
          code: 'ENGINE_HEARTBEAT',
          label: 'Risk Engine Availability',
          status: 'VETO',
          actualValue: 'UNAVAILABLE',
          limitValue: 'HEALTHY',
          detail: 'FAIL-CLOSED: Risk engine is unavailable. No new orders permitted.',
          immutable: true,
        },
      ],
      vetoReasons: ['FAIL-CLOSED: Risk engine unavailable.'],
      currencyExposureImpact: [],
      correlationWarning: null,
      evaluatedAt,
    };
  }

  // Absolute hard cap immutable ceiling (never above 1.0%)
  const hardMaxPct = Math.min(1.0, Math.max(0.1, config.hardMaxRiskPerTradePct));
  const configuredRiskPct = Math.min(
    params.requestedRiskPctOverride ?? config.defaultRiskPerTradePct,
    config.defaultRiskPerTradePct
  );
  const clampedRiskPct = Math.min(configuredRiskPct, hardMaxPct);

  // Dynamic daily risk budget tightening (tightens ONLY, never raises hard max or resets)
  const initialDailyRiskUsd = account.equityUsd * (config.maxDailyLossPct / 100);
  const realizedLossToday = Math.max(0, -account.realizedPnlTodayUsd);
  const openRiskUsd = activePositions.reduce((s, p) => s + p.riskUsd, 0);
  let dynamicDailyBudgetCapUsd = initialDailyRiskUsd;
  if (config.dynamicDailyRiskTighteningEnabled && realizedLossToday > 0) {
    // Tighten remaining allowed daily loss fraction after losses
    const lossRatio = Math.min(1, realizedLossToday / Math.max(1, initialDailyRiskUsd));
    dynamicDailyBudgetCapUsd = initialDailyRiskUsd * (1 - lossRatio * 0.25);
  }
  const dynamicDailyBudgetRemainingUsd = Math.max(
    0,
    Number((dynamicDailyBudgetCapUsd - realizedLossToday - openRiskUsd).toFixed(2))
  );

  const stopDistancePips =
    direction === 'NO_TRADE' ? 0 : Number((Math.abs(entryPrice - stopLossPrice) / spec.pipSize).toFixed(1));
  const takeProfitPips =
    direction === 'NO_TRADE' ? 0 : Number((Math.abs(takeProfitPrice - entryPrice) / spec.pipSize).toFixed(1));
  const pipValuePerLotUsd = getPipValuePerLotUsd(instrument, entryPrice);
  const targetCashRiskUsd = Number(((account.equityUsd * clampedRiskPct) / 100).toFixed(2));
  const effectiveCashRiskUsd = Math.min(targetCashRiskUsd, dynamicDailyBudgetRemainingUsd > 0 ? dynamicDailyBudgetRemainingUsd : targetCashRiskUsd);

  const rawLots =
    stopDistancePips > 0 && pipValuePerLotUsd > 0
      ? effectiveCashRiskUsd / (stopDistancePips * pipValuePerLotUsd)
      : 0;
  // Round down to nearest micro-lot (0.01 = 1,000 units) for conservative sizing
  const positionSizeLots = Math.max(0, Math.floor(rawLots * 100) / 100);
  const positionSizeUnits = Math.round(positionSizeLots * spec.contractSize);
  const actualCashRiskUsd = Number((positionSizeLots * stopDistancePips * pipValuePerLotUsd).toFixed(2));
  const actualRiskPct = account.equityUsd > 0 ? Number(((actualCashRiskUsd / account.equityUsd) * 100).toFixed(3)) : 0;
  const riskRewardRatio = stopDistancePips > 0 ? Number((takeProfitPips / stopDistancePips).toFixed(2)) : 0;

  const notionalUsd = spec.base === 'USD' ? positionSizeUnits : positionSizeUnits * entryPrice;
  const existingNotionalUsd = activePositions.reduce((s, p) => {
    const pSpec = INSTRUMENT_SPECS[p.instrument];
    return s + (pSpec.base === 'USD' ? p.units : p.units * p.currentPrice);
  }, 0);
  const totalNotionalUsd = existingNotionalUsd + notionalUsd;
  const effectiveLeverage = account.equityUsd > 0 ? Number((totalNotionalUsd / account.equityUsd).toFixed(2)) : 0;
  const estimatedMarginUsd = Number((notionalUsd / Math.max(1, config.maxLeverage)).toFixed(2));

  const checks: RiskCheckItem[] = [];
  const vetoReasons: string[] = [];

  const pushCheck = (item: RiskCheckItem) => {
    checks.push(item);
    if (item.status === 'VETO') {
      vetoReasons.push(`${item.label}: ${item.detail}`);
    }
  };

  // 1. Environment verification (demo-only hard boundary)
  pushCheck({
    code: 'DEMO_ENV_VERIFIED',
    label: 'Demo Environment Gate',
    status: account.verifiedDemo && account.environment === 'DEMO_SIMULATOR' ? 'PASS' : 'VETO',
    actualValue: account.verifiedDemo ? `${account.environment}` : 'UNVERIFIED',
    limitValue: 'VERIFIED DEMO ONLY',
    detail: account.verifiedDemo
      ? 'Account and endpoint strictly verified as non-live demo simulator.'
      : 'Unverified account environment. Fail-closed block.',
    immutable: true,
  });

  // 2. Kill Switch
  pushCheck({
    code: 'KILL_SWITCH',
    label: 'Kill Switch State',
    status: killSwitch.active ? 'VETO' : 'PASS',
    actualValue: killSwitch.active ? 'ACTIVE (BLOCKING)' : 'DISARMED',
    limitValue: 'DISARMED',
    detail: killSwitch.active
      ? `Kill switch active (${killSwitch.policy}): ${killSwitch.reason ?? 'Owner halt'}`
      : 'No active owner kill-switch halt.',
    immutable: true,
  });

  // 3. Mandatory Stop-Loss & Directional Validity
  const validStopDirection =
    direction === 'BUY'
      ? stopLossPrice < entryPrice && takeProfitPrice > entryPrice
      : direction === 'SELL'
        ? stopLossPrice > entryPrice && takeProfitPrice < entryPrice
        : false;
  pushCheck({
    code: 'MANDATORY_STOP_LOSS',
    label: 'Mandatory Stop-Loss',
    status: direction !== 'NO_TRADE' && validStopDirection && stopDistancePips >= 4 ? 'PASS' : 'VETO',
    actualValue: direction === 'NO_TRADE' ? 'NO_TRADE' : `${stopDistancePips.toFixed(1)} pips`,
    limitValue: '>= 4.0 pips valid side',
    detail:
      direction === 'NO_TRADE'
        ? 'No directional trade proposed.'
        : validStopDirection
          ? 'Stop-loss and take-profit placed deterministically on valid side of entry.'
          : 'Invalid stop/target geometry relative to trade direction.',
    immutable: true,
  });

  // 4. Per-Trade Risk Hard Cap
  pushCheck({
    code: 'PER_TRADE_RISK_CAP',
    label: 'Per-Trade Risk Cap',
    status:
      params.requestedRiskPctOverride && params.requestedRiskPctOverride > hardMaxPct
        ? 'VETO'
        : actualRiskPct <= hardMaxPct
          ? 'PASS'
          : 'VETO',
    actualValue: `${actualRiskPct.toFixed(2)}% ($${actualCashRiskUsd.toFixed(2)})`,
    limitValue: `<= ${config.defaultRiskPerTradePct.toFixed(2)}% (hard ${hardMaxPct.toFixed(2)}%)`,
    detail:
      params.requestedRiskPctOverride && params.requestedRiskPctOverride > hardMaxPct
        ? `Requested ${params.requestedRiskPctOverride}% breaches immutable hard cap ${hardMaxPct}%.`
        : 'Position size rounded down conservatively inside demo risk cap.',
    immutable: true,
  });

  // 5. Daily Loss & Dynamic Risk Budget
  const dailyLossPct = (realizedLossToday / Math.max(1, account.startingEquityUsd)) * 100;
  pushCheck({
    code: 'DAILY_LOSS_LIMIT',
    label: 'Daily Loss & Budget',
    status:
      dailyLossPct >= config.maxDailyLossPct || dynamicDailyBudgetRemainingUsd <= 0
        ? 'VETO'
        : dailyLossPct >= config.maxDailyLossPct * 0.7
          ? 'WARN'
          : 'PASS',
    actualValue: `${dailyLossPct.toFixed(2)}% used ($${dynamicDailyBudgetRemainingUsd.toFixed(0)} left)`,
    limitValue: `<= ${config.maxDailyLossPct.toFixed(2)}% daily`,
    detail:
      dynamicDailyBudgetRemainingUsd <= 0
        ? 'Dynamic daily risk budget exhausted. Trading halted until next session.'
        : 'Within tightened daily risk budget.',
    immutable: true,
  });

  // 6. Max Drawdown
  pushCheck({
    code: 'MAX_DRAWDOWN',
    label: 'Max Portfolio Drawdown',
    status: account.maxDrawdownPct >= config.maxDrawdownPct ? 'VETO' : 'PASS',
    actualValue: `${account.maxDrawdownPct.toFixed(2)}%`,
    limitValue: `<= ${config.maxDrawdownPct.toFixed(2)}%`,
    detail: 'Tracks peak-to-trough equity across closed and floating demo PnL.',
    immutable: true,
  });

  // 7. Concurrent Positions & Trades Per Day
  pushCheck({
    code: 'CONCURRENT_POSITIONS',
    label: 'Max Concurrent Positions',
    status: activePositions.length >= config.maxConcurrentPositions ? 'VETO' : 'PASS',
    actualValue: `${activePositions.length} open`,
    limitValue: `<= ${config.maxConcurrentPositions}`,
    detail: 'Prevents over-concentration of open demo positions.',
    immutable: true,
  });

  pushCheck({
    code: 'TRADES_PER_DAY',
    label: 'Max Trades Per Day',
    status: account.tradesExecutedToday >= config.maxTradesPerDay ? 'VETO' : 'PASS',
    actualValue: `${account.tradesExecutedToday} today`,
    limitValue: `<= ${config.maxTradesPerDay}`,
    detail: 'Prevents overtrading and churning.',
    immutable: true,
  });

  // 8. Leverage & Total Exposure
  pushCheck({
    code: 'MAX_LEVERAGE',
    label: 'Effective Leverage',
    status: effectiveLeverage > config.maxLeverage ? 'VETO' : 'PASS',
    actualValue: `${effectiveLeverage.toFixed(2)}x`,
    limitValue: `<= ${config.maxLeverage.toFixed(1)}x`,
    detail: 'Combined notional exposure across existing + proposed positions.',
    immutable: true,
  });

  // 9. Minimum Reward / Risk
  pushCheck({
    code: 'MIN_REWARD_RISK',
    label: 'Minimum Reward / Risk',
    status: riskRewardRatio >= config.minRewardRisk ? 'PASS' : 'VETO',
    actualValue: `${riskRewardRatio.toFixed(2)}R`,
    limitValue: `>= ${config.minRewardRisk.toFixed(2)}R`,
    detail: 'Target distance divided by deterministic stop distance.',
    immutable: false,
  });

  // 10. Quote Freshness & Spread Limit
  const quoteOk =
    snapshot.dataQuality.isValid &&
    snapshot.dataQuality.quoteAgeSeconds <= config.maxQuoteAgeSeconds &&
    snapshot.spreadPips <= config.maxSpreadPips;
  pushCheck({
    code: 'MARKET_DATA_QUALITY',
    label: 'Quote Freshness & Spread',
    status: quoteOk ? 'PASS' : 'VETO',
    actualValue: `${snapshot.spreadPips.toFixed(2)}p / ${snapshot.dataQuality.quoteAgeSeconds.toFixed(1)}s`,
    limitValue: `<= ${config.maxSpreadPips.toFixed(2)}p / ${config.maxQuoteAgeSeconds}s`,
    detail: quoteOk ? 'Snapshot verified fresh and spread inside limit.' : snapshot.dataQuality.issues.join(' '),
    immutable: true,
  });

  // 11. Economic Calendar Blackout Gate
  pushCheck({
    code: 'CALENDAR_GATE',
    label: 'Economic Calendar Gate',
    status: calendarGate.isAllowed ? 'PASS' : 'VETO',
    actualValue: calendarGate.feedAvailable ? (calendarGate.isAllowed ? 'CLEAR' : 'BLACKOUT') : 'FEED_DOWN',
    limitValue: `No HIGH impact -${config.postEventCooldownMinutes}m/+${config.preEventBlackoutMinutes}m`,
    detail: calendarGate.reason,
    immutable: true,
  });

  // 12. Session-Close No-Overnight Rule
  const currentUtcHour = (params.now ?? new Date()).getUTCHours();
  const insideOvernightCutoff = currentUtcHour >= config.sessionCloseUtcHour;
  pushCheck({
    code: 'SESSION_CLOSE_RULE',
    label: 'No-Overnight Session Rule',
    status: insideOvernightCutoff ? 'VETO' : 'PASS',
    actualValue: `${String(currentUtcHour).padStart(2, '0')}:00 UTC`,
    limitValue: `Cutoff ${String(config.sessionCloseUtcHour).padStart(2, '0')}:00 UTC`,
    detail: insideOvernightCutoff
      ? 'Past session-close cutoff; overnight demo positions are disabled.'
      : 'Within intraday execution window.',
    immutable: true,
  });

  // 13. Currency Exposure & Correlation Concentration
  const pendingSim =
    direction !== 'NO_TRADE' && positionSizeUnits > 0
      ? [{ instrument, direction, units: positionSizeUnits, price: entryPrice }]
      : [];
  const exposure = calculateCurrencyExposure({
    openPositions: activePositions,
    pendingApproved: pendingSim,
    equityUsd: account.equityUsd,
    maxCurrencyConcentrationPct: config.maxCurrencyConcentrationPct,
  });
  const blockedCurrency = exposure.items.find((i) => i.status === 'BLOCK');
  pushCheck({
    code: 'CURRENCY_CORRELATION',
    label: 'Currency Concentration',
    status: blockedCurrency ? 'VETO' : exposure.correlationWarning ? 'WARN' : 'PASS',
    actualValue: exposure.items[0] ? `${exposure.items[0].currency} ${exposure.items[0].pctOfEquity}%` : '0%',
    limitValue: `<= ${config.maxCurrencyConcentrationPct}% eq`,
    detail: exposure.correlationWarning ?? 'Currency exposure balanced across majors.',
    immutable: true,
  });

  return {
    approved: vetoReasons.length === 0 && positionSizeUnits > 0 && direction !== 'NO_TRADE',
    engineStatus: 'HEALTHY',
    positionSizeUnits,
    positionSizeLots,
    cashRiskUsd: actualCashRiskUsd,
    riskPctOfEquity: actualRiskPct,
    hardMaxRiskPct: hardMaxPct,
    dynamicDailyBudgetRemainingUsd,
    dynamicDailyBudgetCapUsd: Number(dynamicDailyBudgetCapUsd.toFixed(2)),
    riskRewardRatio,
    stopDistancePips,
    takeProfitPips,
    pipValuePerLotUsd,
    estimatedMarginUsd,
    effectiveLeverage,
    checks,
    vetoReasons,
    currencyExposureImpact: exposure.items,
    correlationWarning: exposure.correlationWarning,
    evaluatedAt,
  };
}
