import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { buildDailyResearchDigest, runSimulatedBacktest } from './backtester.ts';
import { appendAuditEvent, computeProposalHash, verifyAuditChain } from './crypto_audit.ts';
import { computeFeaturesAndRegime } from './feature_engine.ts';
import {
  WATCHLIST_DEFAULT,
  evaluateCalendarGate,
  generateMarketSnapshot,
  generateSeedCalendarEvents,
} from './market_data.ts';
import {
  computeRankingBreakdown,
  isGeminiConfigured,
  orchestrateMultiModelResearch,
} from './model_orchestrator.ts';
import { calculateCurrencyExposure, evaluateDeterministicRisk } from './risk_engine.ts';
import type {
  AuditEvent,
  BacktestRun,
  CalendarEvent,
  CostBudgetState,
  DemoAccount,
  DemoOrder,
  DemoPosition,
  ExperimentRecord,
  HealthComponent,
  HealthScoreReport,
  Instrument,
  KillSwitchState,
  MarketSnapshot,
  OperatingMode,
  Proposal,
  RiskConfig,
  SystemStatePayload,
  Timeframe,
  UserRole,
} from '../src/shared/types.ts';

interface PersistedDb {
  operatingMode: OperatingMode;
  modeReason: string;
  activeRole: UserRole;
  account: DemoAccount;
  config: RiskConfig;
  killSwitch: KillSwitchState;
  snapshots: MarketSnapshot[];
  calendarEvents: CalendarEvent[];
  calendarFeedAvailable: boolean;
  proposals: Proposal[];
  orders: DemoOrder[];
  positions: DemoPosition[];
  auditLedger: AuditEvent[];
  costBudget: CostBudgetState;
  backtest: BacktestRun;
  experiments: ExperimentRecord[];
  watchlist: Instrument[];
  seedCounter: number;
}

const DB_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'fx_autopilot_db.json');

export function createDefaultConfig(): RiskConfig {
  return {
    version: 'risk-cfg-v2.0',
    defaultRiskPerTradePct: 0.5,
    hardMaxRiskPerTradePct: 1.0,
    maxDailyLossPct: 1.5,
    maxDrawdownPct: 5.0,
    maxConcurrentPositions: 3,
    maxTradesPerDay: 6,
    maxTotalExposurePct: 300,
    maxLeverage: 10.0,
    minRewardRisk: 1.5,
    maxSpreadPips: 2.0,
    maxQuoteAgeSeconds: 30,
    slippageTolerancePips: 0.8,
    sessionCloseUtcHour: 21,
    dynamicDailyRiskTighteningEnabled: true,
    partialExitsEnabled: false,
    requiredConsensusProviders: 3,
    requiredConsensusMajority: 0.66,
    minReportedConfidenceThreshold: 70,
    preEventBlackoutMinutes: 60,
    postEventCooldownMinutes: 30,
    maxCurrencyConcentrationPct: 150,
    approvalExpirySeconds: 180,
  };
}

export async function generateProposalForSnapshot(params: {
  db: PersistedDb;
  snapshot: MarketSnapshot;
  useLiveGemini?: boolean;
  isReplay?: boolean;
  forceDisagreement?: boolean;
  forceCriticalCritique?: boolean;
  configOverride?: Partial<RiskConfig>;
  actor?: string;
}): Promise<Proposal> {
  const { db, snapshot } = params;
  const cfg = { ...db.config, ...(params.configOverride ?? {}) };
  const isReplay = Boolean(params.isReplay);
  const features = computeFeaturesAndRegime(snapshot, cfg.maxSpreadPips);
  const calendarGate = evaluateCalendarGate({
    instrument: snapshot.instrument,
    events: db.calendarEvents,
    feedAvailable: db.calendarFeedAvailable,
    preEventWindowMinutes: cfg.preEventBlackoutMinutes,
    postEventCooldownMinutes: cfg.postEventCooldownMinutes,
  });

  const degradedMode = db.costBudget.degradedDueToBudget || db.operatingMode === 'REDUCED_MODELS';

  const aiResult = await orchestrateMultiModelResearch({
    snapshot,
    features,
    calendarGate,
    config: cfg,
    useLiveGemini: Boolean(params.useLiveGemini),
    degradedMode,
    forceDisagreement: params.forceDisagreement,
    forceCriticalCritique: params.forceCriticalCritique,
  });

  // Update cost & token tracking
  db.costBudget.totalRequestsToday += aiResult.opinions.length + 1;
  db.costBudget.totalInputTokens += aiResult.totalInputTokens;
  db.costBudget.totalOutputTokens += aiResult.totalOutputTokens;
  db.costBudget.spentTodayUsd = Number((db.costBudget.spentTodayUsd + aiResult.totalCostUsd).toFixed(5));
  db.costBudget.remainingUsd = Math.max(0, Number((db.costBudget.dailyCapUsd - db.costBudget.spentTodayUsd).toFixed(5)));
  if (db.costBudget.spentTodayUsd >= db.costBudget.dailyCapUsd) {
    db.costBudget.degradedDueToBudget = true;
    db.operatingMode = 'RESEARCH_ONLY';
    db.modeReason = 'Daily AI cost budget reached; auto-degraded to RESEARCH_ONLY.';
  }

  // Deterministic trade parameters derived from ATR (never raw LLM sizing)
  const direction = aiResult.consensus.outcome;
  const digits = snapshot.pipSize === 0.01 ? 3 : 5;
  const entryPrice =
    direction === 'BUY' ? snapshot.ask : direction === 'SELL' ? snapshot.bid : snapshot.bid;
  const stopPips = Number(Math.max(10, Math.min(24, features.atrPips * 1.3)).toFixed(1));
  const tpPips = Number((stopPips * 1.9).toFixed(1));
  const stopLossPrice =
    direction === 'BUY'
      ? Number((entryPrice - stopPips * snapshot.pipSize).toFixed(digits))
      : direction === 'SELL'
        ? Number((entryPrice + stopPips * snapshot.pipSize).toFixed(digits))
        : 0;
  const takeProfitPrice =
    direction === 'BUY'
      ? Number((entryPrice + tpPips * snapshot.pipSize).toFixed(digits))
      : direction === 'SELL'
        ? Number((entryPrice - tpPips * snapshot.pipSize).toFixed(digits))
        : 0;

  const riskEvaluation = evaluateDeterministicRisk({
    instrument: snapshot.instrument,
    direction,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    snapshot,
    calendarGate,
    account: db.account,
    openPositions: db.positions,
    config: cfg,
    killSwitch: db.killSwitch,
  });

  let lifecycleState: Proposal['lifecycleState'] = 'NO_TRADE';
  if (direction === 'NO_TRADE' || !aiResult.consensus.eligibleForProposal) {
    lifecycleState = !calendarGate.isAllowed ? 'VETOED' : 'NO_TRADE';
  } else if (!riskEvaluation.approved) {
    lifecycleState = 'VETOED';
  } else if (isReplay || db.operatingMode === 'RESEARCH_ONLY') {
    lifecycleState = 'RESEARCH_SIGNAL';
  } else {
    lifecycleState = 'ELIGIBLE_PROPOSAL';
  }

  const ranking = computeRankingBreakdown({
    features,
    consensus: aiResult.consensus,
    critique: aiResult.critique,
    dataValid: snapshot.dataQuality.isValid,
    riskRewardRatio: riskEvaluation.riskRewardRatio,
  });

  const id = `${isReplay ? 'RPL' : 'PRP'}-${snapshot.instrument}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + cfg.approvalExpirySeconds * 1000).toISOString();

  const proposalHash = computeProposalHash({
    id,
    instrument: snapshot.instrument,
    timeframe: snapshot.timeframe,
    direction,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    stopDistancePips: stopPips,
    takeProfitPips: tpPips,
    snapshotId: snapshot.snapshotId,
    snapshotTimestamp: snapshot.capturedAt,
    strategyVersion: 'fx-ai-consensus-v2.0',
    configVersion: cfg.version,
    featureHash: features.reproducibleHash,
    modelVotesSummary: aiResult.opinions.map((o) => ({
      provider: o.provider,
      modelVersion: o.modelVersion,
      direction: o.direction,
      confidenceScore: o.confidenceScore,
    })),
    critiqueSeverity: aiResult.critique.severity,
    critiqueResolution: aiResult.critique.resolutionStatus,
    positionSizeUnits: riskEvaluation.positionSizeUnits,
    cashRiskUsd: riskEvaluation.cashRiskUsd,
  });

  const proposal: Proposal = {
    id,
    proposalHash,
    hashAlgorithm: 'SHA-256',
    createdAt,
    expiresAt,
    isReplay,
    instrument: snapshot.instrument,
    timeframe: snapshot.timeframe,
    lifecycleState,
    direction,
    entryPrice,
    entryCondition:
      direction === 'NO_TRADE'
        ? 'No entry — standing aside.'
        : `Market execution inside ${snapshot.bid.toFixed(digits)}–${snapshot.ask.toFixed(digits)} (max slip ${cfg.slippageTolerancePips}p)`,
    stopLossPrice,
    takeProfitPrice,
    stopDistancePips: stopPips,
    takeProfitPips: tpPips,
    spreadAtCreationPips: snapshot.spreadPips,
    snapshotId: snapshot.snapshotId,
    snapshotTimestamp: snapshot.capturedAt,
    snapshotQuoteBid: snapshot.bid,
    snapshotQuoteAsk: snapshot.ask,
    strategyVersion: 'fx-ai-consensus-v2.0',
    configVersion: cfg.version,
    features,
    calendarGate,
    modelOpinions: aiResult.opinions,
    consensus: aiResult.consensus,
    critique: aiResult.critique,
    riskEvaluation,
    ranking,
  };

  if (!isReplay) {
    appendAuditEvent(db.auditLedger, {
      actor: params.actor ?? 'SYSTEM',
      actorRole: 'SYSTEM',
      category: 'MODEL_CALL',
      action: params.useLiveGemini ? 'LIVE_GEMINI_EVALUATED' : 'MULTI_MODEL_EVALUATED',
      entityId: id,
      summary: `${snapshot.instrument} ${snapshot.timeframe} → ${lifecycleState} (${direction}, hash ${proposalHash.slice(0, 10)})`,
      metadata: {
        regime: features.regime,
        quantFilterStrength: features.quantFilterStrength,
        critiqueSeverity: aiResult.critique.severity,
        riskApproved: riskEvaluation.approved,
        vetoCount: riskEvaluation.vetoReasons.length,
        costUsd: aiResult.totalCostUsd,
      },
    });
  }

  return proposal;
}

export async function buildInitialDb(): Promise<PersistedDb> {
  const now = new Date();
  const config = createDefaultConfig();
  const snapshots = WATCHLIST_DEFAULT.map((inst, idx) =>
    generateMarketSnapshot({
      instrument: inst,
      timeframe: '15m',
      seedOffset: idx + 12,
      maxSpreadPips: config.maxSpreadPips,
      maxQuoteAgeSeconds: config.maxQuoteAgeSeconds,
      now,
    })
  );

  const calendarEvents = generateSeedCalendarEvents(now);
  const openPos: DemoPosition = {
    id: 'POS-INIT-CAD',
    orderId: 'ORD-DEMO-INIT01',
    proposalId: 'PRP-USDCAD-SEED',
    instrument: 'USDCAD',
    direction: 'SELL',
    units: 35000,
    lots: 0.35,
    entryPrice: 1.3914,
    currentPrice: 1.3895,
    stopLossPrice: 1.3932,
    takeProfitPrice: 1.3878,
    riskUsd: 453.0,
    riskPct: 0.453,
    unrealizedPnlUsd: 47.82,
    swapUsd: 0,
    openedAt: new Date(now.getTime() - 95 * 60_000).toISOString(),
    sessionCloseDeadline: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 21, 0, 0).toISOString(),
    status: 'OPEN',
    partialExitEnabled: false,
  };

  const account: DemoAccount = {
    accountId: 'DEMO-FXA-00491',
    environment: 'DEMO_SIMULATOR',
    endpoint: 'demo://sim-broker.local/v1',
    verifiedDemo: true,
    brokerName: 'FX Autopilot Local Demo Simulator',
    currency: 'USD',
    balanceUsd: 100_214.5,
    equityUsd: 100_262.32,
    realizedPnlTodayUsd: 214.5,
    unrealizedPnlUsd: 47.82,
    startingEquityUsd: 100_000,
    peakEquityUsd: 100_340.0,
    dailyDrawdownPct: 0.08,
    maxDrawdownPct: 0.42,
    tradesExecutedToday: 1,
    maxTradesPerDay: config.maxTradesPerDay,
    dynamicDailyRiskBudgetInitialUsd: 1500,
    dynamicDailyRiskBudgetRemainingUsd: 1047.0,
    lastReconciledAt: now.toISOString(),
  };

  const backtest = runSimulatedBacktest({ instrument: 'EURUSD', timeframe: '15m' });

  const db: PersistedDb = {
    operatingMode: 'VERIFIED_DEMO_TRADING',
    modeReason: 'Demo simulator verified; explicit authenticated human approval required for every order.',
    activeRole: 'APPROVER',
    account,
    config,
    killSwitch: {
      active: false,
      policy: 'LEAVE_STOPS',
    },
    snapshots,
    calendarEvents,
    calendarFeedAvailable: true,
    proposals: [],
    orders: [
      {
        id: 'ORD-DEMO-INIT01',
        idempotencyKey: 'IDEMP-SEED-001',
        proposalId: 'PRP-USDCAD-SEED',
        proposalHash: '9f84b7a2c10de847e9170a8d5a4f1b2c87d2e4c9f8b2a109e33d78c102f4b801',
        brokerEnvironment: 'DEMO_SIMULATOR',
        brokerAccountId: account.accountId,
        instrument: 'USDCAD',
        direction: 'SELL',
        requestedUnits: 35000,
        filledUnits: 35000,
        requestedPrice: 1.3915,
        fillPrice: 1.3914,
        slippagePips: 0.1,
        stopLossPrice: 1.3932,
        takeProfitPrice: 1.3878,
        status: 'FILLED',
        reconciledWithBroker: true,
        commissionUsd: 2.1,
        createdAt: openPos.openedAt,
        updatedAt: openPos.openedAt,
        notes: 'Demo simulator fill reconciled with local mock ledger.',
      },
    ],
    positions: [openPos],
    auditLedger: [],
    costBudget: {
      dailyCapUsd: 2.5,
      spentTodayUsd: 0.0045,
      remainingUsd: 2.4955,
      totalRequestsToday: 12,
      totalInputTokens: 7680,
      totalOutputTokens: 2580,
      avgLatencyMs: 215,
      rateLimitRemainingPerMin: 56,
      thresholdWarningPct: 80,
      degradedDueToBudget: false,
      byProvider: [
        { provider: 'Google Gemini (Live Optional)', requests: 0, tokens: 0, costUsd: 0, avgLatencyMs: 0, uptimePct: 100 },
        { provider: 'Mock OpenAI Adapter', requests: 4, tokens: 3420, costUsd: 0.0016, avgLatencyMs: 185, uptimePct: 100 },
        { provider: 'Mock Anthropic Adapter', requests: 4, tokens: 3420, costUsd: 0.0016, avgLatencyMs: 210, uptimePct: 100 },
        { provider: 'Mock xAI/DeepSeek Adapter', requests: 4, tokens: 3420, costUsd: 0.0013, avgLatencyMs: 245, uptimePct: 100 },
      ],
    },
    backtest,
    experiments: [
      {
        id: 'EXP-2026-001',
        name: 'Baseline HTF Trend + ATR Stop (EURUSD 15m)',
        kind: 'BACKTEST',
        strategyVersion: 'baseline-htf-atr-v1.0',
        parameters: { riskPct: 0.5, spreadPips: 0.9, slippagePips: 0.3, minRR: 1.5 },
        modelVersions: ['non-ai-deterministic'],
        dataRange: '2026-09-25 → 2026-11-23',
        datasetId: 'SIM-FX-EURUSD-15M-60D',
        commitRef: 'local-v2.0',
        environment: 'DEMO_SIMULATOR',
        costUsd: 0,
        metricsSummary: `Net ${backtest.baselineNonAi.netReturnPct}%, PF ${backtest.baselineNonAi.profitFactor}, MaxDD ${backtest.baselineNonAi.maxDrawdownPct}%`,
        netReturnPct: backtest.baselineNonAi.netReturnPct,
        maxDrawdownPct: backtest.baselineNonAi.maxDrawdownPct,
        profitFactor: backtest.baselineNonAi.profitFactor,
        tags: ['baseline', 'non-ai', 'benchmark'],
        notes: 'Transparent non-AI reference benchmark for measuring AI value-add.',
        createdAt: now.toISOString(),
      },
      {
        id: 'EXP-2026-002',
        name: 'AI Consensus + Adversarial Critic (EURUSD 15m)',
        kind: 'BACKTEST',
        strategyVersion: 'fx-ai-consensus-v2.0',
        parameters: { riskPct: 0.5, minProviders: 3, minConf: 70, blackoutMin: 60 },
        modelVersions: ['sim-gpt-trend-v2', 'sim-claude-quant-v2', 'sim-flow-v2', 'critic-rule-sim-v2.0'],
        dataRange: '2026-09-25 → 2026-11-23',
        datasetId: 'SIM-FX-EURUSD-15M-60D',
        commitRef: 'local-v2.0',
        environment: 'DEMO_SIMULATOR',
        costUsd: 0.048,
        metricsSummary: `Net ${backtest.aiAssisted.netReturnPct}%, PF ${backtest.aiAssisted.profitFactor}, MaxDD ${backtest.aiAssisted.maxDrawdownPct}%`,
        netReturnPct: backtest.aiAssisted.netReturnPct,
        maxDrawdownPct: backtest.aiAssisted.maxDrawdownPct,
        profitFactor: backtest.aiAssisted.profitFactor,
        tags: ['ai-consensus', 'critic', 'oos-check'],
        notes: 'Sample size insufficient to prove alpha over baseline. Retain DEMO-only posture.',
        parentExperimentId: 'EXP-2026-001',
        createdAt: now.toISOString(),
      },
    ],
    watchlist: WATCHLIST_DEFAULT,
    seedCounter: 12,
  };

  appendAuditEvent(db.auditLedger, {
    actor: 'SYSTEM',
    actorRole: 'SYSTEM',
    category: 'MODE_CHANGE',
    action: 'BOOT_DEMO_VERIFIED',
    summary: 'FX Autopilot booted strictly in DEMO_SIMULATOR mode; live endpoints blocked.',
    metadata: { endpoint: account.endpoint, hardMaxRiskPct: config.hardMaxRiskPerTradePct },
  });

  // Seed initial proposals across EURUSD, GBPUSD (calendar blackout), USDJPY, AUDUSD
  const seedInsts: Instrument[] = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD'];
  for (const inst of seedInsts) {
    const snap = db.snapshots.find((s) => s.instrument === inst)!;
    const proposal = await generateProposalForSnapshot({
      db,
      snapshot: snap,
      useLiveGemini: false,
      actor: 'SEED_PIPELINE',
    });
    // Ensure fresh demo expiry on initial EURUSD eligible proposal so user can review right away
    if (inst === 'EURUSD' && proposal.lifecycleState === 'ELIGIBLE_PROPOSAL') {
      proposal.expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    }
    db.proposals.push(proposal);
  }

  // Sort proposals by transparent ranking score descending
  db.proposals.sort((a, b) => b.ranking.compositeScore - a.ranking.compositeScore);
  return db;
}

let cachedDb: PersistedDb | null = null;

export async function getDb(): Promise<PersistedDb> {
  if (cachedDb) return cachedDb;
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      cachedDb = JSON.parse(raw) as PersistedDb;
      return cachedDb;
    }
  } catch {
    // Recreate cleanly on corrupted local dev file
  }
  cachedDb = await buildInitialDb();
  saveDb(cachedDb);
  return cachedDb;
}

export function saveDb(db: PersistedDb): void {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
}

export async function resetDb(): Promise<PersistedDb> {
  cachedDb = await buildInitialDb();
  saveDb(cachedDb);
  return cachedDb;
}

export function computeHealthReport(db: PersistedDb): HealthScoreReport {
  const nowIso = new Date().toISOString();
  const staleSnaps = db.snapshots.filter((s) => !s.dataQuality.isValid).length;
  const auditCheck = verifyAuditChain(db.auditLedger);
  const geminiUp = isGeminiConfigured();

  const components: HealthComponent[] = [
    {
      key: 'market_data',
      label: 'Market Data Freshness',
      status: staleSnaps === 0 ? 'HEALTHY' : staleSnaps < 3 ? 'DEGRADED' : 'CRITICAL',
      score: staleSnaps === 0 ? 100 : Math.max(0, 100 - staleSnaps * 30),
      criticalFailure: staleSnaps >= 3,
      detail: staleSnaps === 0 ? `${db.snapshots.length} snapshots validated (OHLC & spread OK).` : `${staleSnaps} snapshot(s) flagged quality errors.`,
      lastCheckedAt: nowIso,
    },
    {
      key: 'demo_broker',
      label: 'Demo Broker Verification',
      status: db.account.verifiedDemo && db.account.environment === 'DEMO_SIMULATOR' ? 'HEALTHY' : 'CRITICAL',
      score: db.account.verifiedDemo ? 100 : 0,
      criticalFailure: !db.account.verifiedDemo,
      detail: db.account.verifiedDemo ? `Verified non-live: ${db.account.endpoint}` : 'Unverified broker environment — orders halted.',
      lastCheckedAt: nowIso,
    },
    {
      key: 'model_providers',
      label: 'Model Provider Pool',
      status: db.costBudget.degradedDueToBudget ? 'DEGRADED' : 'HEALTHY',
      score: db.costBudget.degradedDueToBudget ? 60 : geminiUp ? 100 : 88,
      criticalFailure: false,
      detail: geminiUp
        ? 'Gemini Interactions API configured + 3 local mock adapters ready.'
        : '3 local mock/offline adapters ready (live Gemini key optional).',
      lastCheckedAt: nowIso,
    },
    {
      key: 'calendar_feed',
      label: 'Economic Calendar Feed',
      status: db.calendarFeedAvailable ? 'HEALTHY' : 'CRITICAL',
      score: db.calendarFeedAvailable ? 100 : 0,
      criticalFailure: !db.calendarFeedAvailable,
      detail: db.calendarFeedAvailable ? `${db.calendarEvents.length} events loaded; blackout rules enforced.` : 'Feed outage — FAIL-CLOSED active.',
      lastCheckedAt: nowIso,
    },
    {
      key: 'risk_engine',
      label: 'Deterministic Risk Engine',
      status: 'HEALTHY',
      score: 100,
      criticalFailure: false,
      detail: `Hard cap ${db.config.hardMaxRiskPerTradePct}% immutable; dynamic daily budget active.`,
      lastCheckedAt: nowIso,
    },
    {
      key: 'audit_ledger',
      label: 'Audit Hash Chain',
      status: auditCheck.valid ? 'HEALTHY' : 'CRITICAL',
      score: auditCheck.valid ? 100 : 0,
      criticalFailure: !auditCheck.valid,
      detail: auditCheck.valid ? `${auditCheck.checkedCount} events verified intact (SHA-256 chain).` : auditCheck.reason ?? 'Tamper detected.',
      lastCheckedAt: nowIso,
    },
  ];

  const compositeScore = Math.round(components.reduce((s, c) => s + c.score, 0) / components.length);
  const blockingReasons = components
    .filter((c) => c.criticalFailure)
    .map((c) => `${c.label}: ${c.detail}`);
  if (db.killSwitch.active) {
    blockingReasons.push(`Kill Switch active (${db.killSwitch.policy}).`);
  }

  return {
    compositeScore,
    blocksNewOrders: blockingReasons.length > 0,
    blockingReasons,
    components,
    updatedAt: nowIso,
  };
}

export function buildStatePayload(db: PersistedDb): SystemStatePayload {
  const health = computeHealthReport(db);
  const auditCheck = verifyAuditChain(db.auditLedger);
  const exposure = calculateCurrencyExposure({
    openPositions: db.positions,
    equityUsd: db.account.equityUsd,
    maxCurrencyConcentrationPct: db.config.maxCurrencyConcentrationPct,
  });

  const usedPct = Math.min(
    100,
    ((db.account.dynamicDailyRiskBudgetInitialUsd - db.account.dynamicDailyRiskBudgetRemainingUsd) /
      Math.max(1, db.account.dynamicDailyRiskBudgetInitialUsd)) *
      100
  );

  const dailyDigest = buildDailyResearchDigest({
    proposals: db.proposals,
    backtest: db.backtest,
    totalAiCostUsd: db.costBudget.spentTodayUsd,
    riskBudgetUsedPct: usedPct,
  });

  return {
    operatingMode: db.operatingMode,
    modeReason: db.modeReason,
    activeRole: db.activeRole,
    account: db.account,
    config: db.config,
    killSwitch: db.killSwitch,
    health,
    costBudget: db.costBudget,
    snapshots: db.snapshots,
    calendarEvents: db.calendarEvents,
    proposals: db.proposals,
    orders: db.orders,
    positions: db.positions,
    currencyExposure: exposure.items,
    auditValid: auditCheck.valid,
    auditChainLength: db.auditLedger.length,
    recentAuditEvents: [...db.auditLedger].reverse().slice(0, 60),
    backtest: db.backtest,
    experiments: [...db.experiments].reverse(),
    dailyDigest,
    geminiConfigured: isGeminiConfigured(),
    watchlist: db.watchlist,
    serverTimeUtc: new Date().toISOString(),
  };
}

export function refreshDbSnapshots(db: PersistedDb, timeframe: Timeframe = '15m'): void {
  db.seedCounter += 1;
  const now = new Date();
  db.snapshots = db.watchlist.map((inst, idx) =>
    generateMarketSnapshot({
      instrument: inst,
      timeframe,
      seedOffset: db.seedCounter + idx * 3,
      maxSpreadPips: db.config.maxSpreadPips,
      maxQuoteAgeSeconds: db.config.maxQuoteAgeSeconds,
      now,
    })
  );
  // Update open positions mark-to-market unrealized PnL
  let totalUnrealized = 0;
  for (const pos of db.positions) {
    if (pos.status !== 'OPEN') continue;
    const snap = db.snapshots.find((s) => s.instrument === pos.instrument);
    if (!snap) continue;
    const mark = pos.direction === 'BUY' ? snap.bid : snap.ask;
    const diff = pos.direction === 'BUY' ? mark - pos.entryPrice : pos.entryPrice - mark;
    const pipDiff = diff / snap.pipSize;
    const pipValPerLot = pos.instrument === 'USDJPY' ? 6.52 : 10;
    pos.currentPrice = mark;
    pos.unrealizedPnlUsd = Number((pipDiff * pipValPerLot * pos.lots).toFixed(2));
    totalUnrealized += pos.unrealizedPnlUsd;
  }
  db.account.unrealizedPnlUsd = Number(totalUnrealized.toFixed(2));
  db.account.equityUsd = Number((db.account.balanceUsd + totalUnrealized).toFixed(2));
  db.account.peakEquityUsd = Math.max(db.account.peakEquityUsd, db.account.equityUsd);
  db.account.lastReconciledAt = now.toISOString();
}
