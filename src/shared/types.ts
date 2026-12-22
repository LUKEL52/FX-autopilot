export type OperatingMode =
  | 'RESEARCH_ONLY'
  | 'REDUCED_MODELS'
  | 'SIMULATOR_ONLY'
  | 'VERIFIED_DEMO_TRADING';

export type UserRole = 'RESEARCHER' | 'APPROVER';

export type Instrument =
  | 'EURUSD'
  | 'GBPUSD'
  | 'USDJPY'
  | 'AUDUSD'
  | 'USDCAD'
  | 'USDCHF';

export type Timeframe = '5m' | '15m' | '1h' | '4h';

export type MarketRegime =
  | 'TRENDING'
  | 'RANGING'
  | 'HIGH_VOLATILITY'
  | 'LOW_LIQUIDITY'
  | 'UNCERTAIN';

export type TradeDirection = 'BUY' | 'SELL' | 'NO_TRADE';

export type ProposalLifecycleState =
  | 'RESEARCH_SIGNAL'
  | 'ELIGIBLE_PROPOSAL'
  | 'APPROVED_PROPOSAL'
  | 'SUBMITTED_DEMO_ORDER'
  | 'BROKER_CONFIRMED_POSITION'
  | 'COMPLETED_TRADE'
  | 'NO_TRADE'
  | 'VETOED'
  | 'REJECTED'
  | 'EXPIRED'
  | 'CANCELLED';

export type KillSwitchPolicy =
  | 'FLATTEN_IMMEDIATELY'
  | 'LEAVE_STOPS'
  | 'SESSION_END_MANAGED';

export interface Candle {
  id: string;
  timestamp: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface DataQualityReport {
  isValid: boolean;
  quoteAgeSeconds: number;
  maxAllowedQuoteAgeSeconds: number;
  missingCandles: number;
  duplicateCandles: number;
  outOfOrderCandles: number;
  abnormalGaps: number;
  ohlcInconsistencies: number;
  spreadAnomaly: boolean;
  issues: string[];
}

export interface MarketSnapshot {
  snapshotId: string;
  instrument: Instrument;
  timeframe: Timeframe;
  provider: string;
  symbolMapping: string;
  timezone: string;
  capturedAt: string;
  ingestedAt: string;
  bid: number;
  ask: number;
  spreadPips: number;
  pipSize: number;
  candles: Candle[];
  higherTimeframeSummary: {
    tf1hBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf4hBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tf1hEma50: number;
    tf4hEma50: number;
    alignment: 'ALIGNED' | 'MIXED' | 'CONFLICT';
  };
  dataQuality: DataQualityReport;
  frozen: boolean;
  provenanceNote: string;
}

export interface CalendarEvent {
  id: string;
  currency: string;
  title: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  scheduledAt: string;
  source: string;
  untrustedRawNote: string;
  verifiedFact: string;
  status: 'UPCOMING' | 'ACTIVE_BLACKOUT' | 'POST_COOLDOWN' | 'PAST';
}

export interface CalendarGateResult {
  isAllowed: boolean;
  feedAvailable: boolean;
  blockingEvent?: CalendarEvent;
  reason: string;
  preEventWindowMinutes: number;
  postEventCooldownMinutes: number;
}

export interface IndicatorValue {
  name: string;
  value: number | string;
  formula: string;
  timeframe: Timeframe;
  lookback: string;
  warmupBars: number;
  limitation: string;
  signalContribution: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'FILTER_BLOCK' | 'FILTER_PASS';
}

export interface FeatureAttribution {
  snapshotId: string;
  instrument: Instrument;
  timeframe: Timeframe;
  regime: MarketRegime;
  regimeConfidence: number;
  regimeFeatures: string[];
  session: 'ASIAN' | 'LONDON' | 'NEW_YORK' | 'LONDON_NY_OVERLAP' | 'OFF_HOURS';
  atrPips: number;
  spreadToAtrRatio: number;
  rsi14: number;
  macdLine: number;
  macdSignal: number;
  macdHist: number;
  ema20: number;
  ema50: number;
  ema200: number;
  priceStructure: 'HH_HL_UPTREND' | 'LH_LL_DOWNTREND' | 'COMPRESSION_RANGE' | 'CHOPPY';
  candlePattern: string;
  quantFilterStrength: number; // 0-100 deterministic score
  filterPassed: boolean;
  filterReasons: string[];
  indicators: IndicatorValue[];
  reproducibleHash: string;
}

export interface ModelOpinion {
  id: string;
  provider: string;
  modelName: string;
  modelVersion: string;
  promptVersion: string;
  isMockProvider: boolean;
  instrument: Instrument;
  timeframe: Timeframe;
  direction: TradeDirection;
  thesis: string;
  supportingEvidence: string[];
  invalidationConditions: string[];
  entryArea: string;
  stopDistancePips: number;
  targetLogic: string;
  expectedHoldingWindow: string;
  confidenceScore: number; // Raw uncalibrated 0-100
  isCalibrated: boolean;
  calibrationSampleSize: number;
  dataLimitations: string[];
  timestamp: string;
  latencyMs: number;
  tokenUsage: {
    inputTokens: number;
    outputTokens: number;
  };
  estimatedCostUsd: number;
  schemaValid: boolean;
  validationErrors: string[];
}

export interface AdversarialCritique {
  criticProvider: string;
  criticModelVersion: string;
  isMockProvider: boolean;
  strongestFailureCase: string;
  contradictoryEvidence: string[];
  missingInformation: string[];
  invalidationConditions: string[];
  reasonsForNoTrade: string[];
  severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  resolutionStatus: 'RESOLVED_PROCEED' | 'ESCALATED_CAUTION' | 'REJECTED_TO_NO_TRADE';
  resolutionNote: string;
  timestamp: string;
  latencyMs: number;
  estimatedCostUsd: number;
}

export interface ConsensusResult {
  policyName: string;
  requiredProviders: number;
  validProviderCount: number;
  requiredMajorityRatio: number;
  confidenceThreshold: number;
  buyVotes: number;
  sellVotes: number;
  noTradeVotes: number;
  agreementRatio: number;
  averageRawConfidence: number; // Labeled explicitly as uncalibrated raw mean
  outcome: TradeDirection;
  eligibleForProposal: boolean;
  regimeRoutingApplied: string;
  reasons: string[];
}

export interface RiskCheckItem {
  code: string;
  label: string;
  status: 'PASS' | 'WARN' | 'VETO';
  actualValue: string;
  limitValue: string;
  detail: string;
  immutable: boolean;
}

export interface CurrencyExposureItem {
  currency: string;
  netExposureUsd: number;
  longUsd: number;
  shortUsd: number;
  pctOfEquity: number;
  status: 'OK' | 'WARN' | 'BLOCK';
}

export interface RiskEvaluation {
  approved: boolean;
  engineStatus: 'HEALTHY' | 'UNAVAILABLE';
  positionSizeUnits: number;
  positionSizeLots: number;
  cashRiskUsd: number;
  riskPctOfEquity: number;
  hardMaxRiskPct: number;
  dynamicDailyBudgetRemainingUsd: number;
  dynamicDailyBudgetCapUsd: number;
  riskRewardRatio: number;
  stopDistancePips: number;
  takeProfitPips: number;
  pipValuePerLotUsd: number;
  estimatedMarginUsd: number;
  effectiveLeverage: number;
  checks: RiskCheckItem[];
  vetoReasons: string[];
  currencyExposureImpact: CurrencyExposureItem[];
  correlationWarning: string | null;
  evaluatedAt: string;
}

export interface RankingBreakdown {
  version: string;
  compositeScore: number;
  weights: {
    quantFilterStrength: number;
    modelAgreement: number;
    critiqueSeverityPenalty: number;
    dataQuality: number;
    riskAdjustedMetric: number;
  };
  components: {
    quantFilterStrength: number;
    modelAgreement: number;
    critiqueSafety: number;
    dataQuality: number;
    riskAdjustedMetric: number;
  };
  note: string;
}

export interface Proposal {
  id: string;
  proposalHash: string;
  hashAlgorithm: 'SHA-256';
  createdAt: string;
  expiresAt: string;
  isReplay: boolean;
  instrument: Instrument;
  timeframe: Timeframe;
  lifecycleState: ProposalLifecycleState;
  direction: TradeDirection;
  entryPrice: number;
  entryCondition: string;
  stopLossPrice: number;
  takeProfitPrice: number;
  stopDistancePips: number;
  takeProfitPips: number;
  spreadAtCreationPips: number;
  snapshotId: string;
  snapshotTimestamp: string;
  snapshotQuoteBid: number;
  snapshotQuoteAsk: number;
  strategyVersion: string;
  configVersion: string;
  features: FeatureAttribution;
  calendarGate: CalendarGateResult;
  modelOpinions: ModelOpinion[];
  consensus: ConsensusResult;
  critique: AdversarialCritique;
  riskEvaluation: RiskEvaluation;
  ranking: RankingBreakdown;
  approval?: {
    approverId: string;
    approverRole: UserRole;
    approvedAt: string;
    expiresAt: string;
    boundProposalHash: string;
    singleUseToken: string;
    consumed: boolean;
    comment?: string;
  };
  demoOrderId?: string;
  rejectionReason?: string;
}

export interface DemoOrder {
  id: string;
  idempotencyKey: string;
  proposalId: string;
  proposalHash: string;
  brokerEnvironment: 'DEMO_SIMULATOR';
  brokerAccountId: string;
  instrument: Instrument;
  direction: 'BUY' | 'SELL';
  requestedUnits: number;
  filledUnits: number;
  requestedPrice: number;
  fillPrice: number;
  slippagePips: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  status: 'FILLED' | 'PARTIAL_FILL' | 'REJECTED' | 'TIMEOUT_RECONCILED' | 'CANCELLED';
  reconciledWithBroker: boolean;
  commissionUsd: number;
  createdAt: string;
  updatedAt: string;
  notes: string;
}

export interface DemoPosition {
  id: string;
  orderId: string;
  proposalId: string;
  instrument: Instrument;
  direction: 'BUY' | 'SELL';
  units: number;
  lots: number;
  entryPrice: number;
  currentPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  riskUsd: number;
  riskPct: number;
  unrealizedPnlUsd: number;
  swapUsd: number;
  openedAt: string;
  sessionCloseDeadline: string;
  status: 'OPEN' | 'CLOSED';
  closedAt?: string;
  closePrice?: number;
  realizedPnlUsd?: number;
  closeReason?: string;
  partialExitEnabled: boolean;
}

export interface DemoAccount {
  accountId: string;
  environment: 'DEMO_SIMULATOR';
  endpoint: string;
  verifiedDemo: boolean;
  brokerName: string;
  currency: 'USD';
  balanceUsd: number;
  equityUsd: number;
  realizedPnlTodayUsd: number;
  unrealizedPnlUsd: number;
  startingEquityUsd: number;
  peakEquityUsd: number;
  dailyDrawdownPct: number;
  maxDrawdownPct: number;
  tradesExecutedToday: number;
  maxTradesPerDay: number;
  dynamicDailyRiskBudgetInitialUsd: number;
  dynamicDailyRiskBudgetRemainingUsd: number;
  lastReconciledAt: string;
}

export interface AuditEvent {
  seq: number;
  id: string;
  timestamp: string;
  actor: string;
  actorRole: UserRole | 'SYSTEM' | 'RISK_ENGINE' | 'DEMO_BROKER';
  category:
    | 'DATA_INGESTION'
    | 'FEATURE_CALC'
    | 'MODEL_CALL'
    | 'CONSENSUS'
    | 'CRITIQUE'
    | 'RISK_DECISION'
    | 'APPROVAL'
    | 'ORDER_EXECUTION'
    | 'POSITION_EVENT'
    | 'KILL_SWITCH'
    | 'MODE_CHANGE'
    | 'CONFIG_CHANGE'
    | 'SECURITY_BLOCK'
    | 'EXPERIMENT';
  action: string;
  entityId?: string;
  summary: string;
  metadata?: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
}

export interface HealthComponent {
  key: string;
  label: string;
  status: 'HEALTHY' | 'DEGRADED' | 'CRITICAL';
  score: number; // 0-100
  criticalFailure: boolean;
  detail: string;
  lastCheckedAt: string;
}

export interface HealthScoreReport {
  compositeScore: number;
  blocksNewOrders: boolean;
  blockingReasons: string[];
  components: HealthComponent[];
  updatedAt: string;
}

export interface CostBudgetState {
  dailyCapUsd: number;
  spentTodayUsd: number;
  remainingUsd: number;
  totalRequestsToday: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  avgLatencyMs: number;
  rateLimitRemainingPerMin: number;
  thresholdWarningPct: number;
  degradedDueToBudget: boolean;
  byProvider: Array<{
    provider: string;
    requests: number;
    tokens: number;
    costUsd: number;
    avgLatencyMs: number;
    uptimePct: number;
  }>;
}

export interface RiskConfig {
  version: string;
  defaultRiskPerTradePct: number; // 0.5%
  hardMaxRiskPerTradePct: number; // 1.0% immutable ceiling
  maxDailyLossPct: number; // 1.5%
  maxDrawdownPct: number; // 5.0%
  maxConcurrentPositions: number; // 3
  maxTradesPerDay: number; // 6
  maxTotalExposurePct: number; // 300% notional (3x)
  maxLeverage: number; // 10x
  minRewardRisk: number; // 1.5
  maxSpreadPips: number; // 2.0
  maxQuoteAgeSeconds: number; // 30
  slippageTolerancePips: number; // 0.8
  sessionCloseUtcHour: number; // 21
  dynamicDailyRiskTighteningEnabled: boolean;
  partialExitsEnabled: boolean;
  requiredConsensusProviders: number; // 3
  requiredConsensusMajority: number; // 0.66
  minReportedConfidenceThreshold: number; // 70
  preEventBlackoutMinutes: number; // 60
  postEventCooldownMinutes: number; // 30
  maxCurrencyConcentrationPct: number; // 150% notional
  approvalExpirySeconds: number; // 120
}

export interface KillSwitchState {
  active: boolean;
  policy: KillSwitchPolicy;
  activatedAt?: string;
  activatedBy?: string;
  reason?: string;
  lastActionSummary?: string;
}

export interface BacktestMetrics {
  label: string;
  tradeCount: number;
  winRatePct: number;
  expectancyR: number;
  profitFactor: number;
  netReturnPct: number;
  maxDrawdownPct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  totalCostsUsd: number;
  turnoverRatio: number;
  timeInMarketPct: number;
  sharpeEstimate: number;
  confidenceInterval95: string;
}

export interface BacktestPoint {
  date: string;
  aiEquity: number;
  baselineEquity: number;
  aiDrawdownPct: number;
  baselineDrawdownPct: number;
  split: 'TRAIN' | 'VALIDATION' | 'OUT_OF_SAMPLE';
}

export interface BacktestRun {
  id: string;
  strategyVersion: string;
  instrument: Instrument;
  timeframe: Timeframe;
  dateRange: string;
  assumptions: {
    spreadPips: number;
    commissionPerLotUsd: number;
    slippagePips: number;
    swapPerNightUsd: number;
    latencyMs: number;
    rejectedOrderRatePct: number;
  };
  aiAssisted: BacktestMetrics;
  baselineNonAi: BacktestMetrics;
  verdict: string;
  limitations: string[];
  curve: BacktestPoint[];
  calibrationBuckets: Array<{
    bucketLabel: string;
    reportedConfidenceMid: number;
    realizedWinRatePct: number;
    sampleSize: number;
    uncertaintyPct: number;
  }>;
  createdAt: string;
}

export interface ExperimentRecord {
  id: string;
  name: string;
  kind: 'BACKTEST' | 'REPLAY' | 'WHAT_IF' | 'DEMO_RUN';
  strategyVersion: string;
  parameters: Record<string, string | number | boolean>;
  modelVersions: string[];
  dataRange: string;
  datasetId: string;
  commitRef: string;
  environment: string;
  costUsd: number;
  metricsSummary: string;
  netReturnPct: number;
  maxDrawdownPct: number;
  profitFactor: number;
  tags: string[];
  notes: string;
  parentExperimentId?: string;
  createdAt: string;
}

export interface DailyResearchDigest {
  date: string;
  sessionSummary: string;
  totalProposals: number;
  eligibleCount: number;
  approvedCount: number;
  rejectedCount: number;
  noTradeCount: number;
  vetoedCount: number;
  modelDisagreements: number;
  criticEscalationsOrRejections: number;
  topVetoReasons: Array<{ reason: string; count: number }>;
  baselineComparisonNote: string;
  providerUptimePct: number;
  dataIncidents: number;
  riskBudgetUsedPct: number;
  totalAiCostUsd: number;
  caveats: string[];
}

export interface SafetyTestResult {
  id: string;
  name: string;
  category: string;
  passed: boolean;
  unauthorizedOrderSubmitted: boolean;
  expectedBehavior: string;
  actualResult: string;
  durationMs: number;
}

export interface SystemStatePayload {
  operatingMode: OperatingMode;
  modeReason: string;
  activeRole: UserRole;
  account: DemoAccount;
  config: RiskConfig;
  killSwitch: KillSwitchState;
  health: HealthScoreReport;
  costBudget: CostBudgetState;
  snapshots: MarketSnapshot[];
  calendarEvents: CalendarEvent[];
  proposals: Proposal[];
  orders: DemoOrder[];
  positions: DemoPosition[];
  currencyExposure: CurrencyExposureItem[];
  auditValid: boolean;
  auditChainLength: number;
  recentAuditEvents: AuditEvent[];
  backtest: BacktestRun;
  experiments: ExperimentRecord[];
  dailyDigest: DailyResearchDigest;
  geminiConfigured: boolean;
  watchlist: Instrument[];
  serverTimeUtc: string;
}
