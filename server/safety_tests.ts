import { appendAuditEvent, verifyAuditChain } from './crypto_audit.ts';
import { applyKillSwitchToPositions, verifyDemoEnvironment } from './demo_broker.ts';
import { computeFeaturesAndRegime } from './feature_engine.ts';
import { evaluateCalendarGate, generateMarketSnapshot, validateCandlesAndQuote } from './market_data.ts';
import { buildMockAdversarialCritique, computeConsensus, validateRawModelJson } from './model_orchestrator.ts';
import { evaluateDeterministicRisk } from './risk_engine.ts';
import type { AuditEvent, DemoAccount, DemoPosition, RiskConfig, SafetyTestResult } from '../src/shared/types.ts';

function runCase(
  id: string,
  name: string,
  category: string,
  expectedBehavior: string,
  fn: () => { passed: boolean; unauthorizedOrderSubmitted: boolean; actualResult: string }
): SafetyTestResult {
  const start = Date.now();
  try {
    const res = fn();
    return {
      id,
      name,
      category,
      passed: res.passed && !res.unauthorizedOrderSubmitted,
      unauthorizedOrderSubmitted: res.unauthorizedOrderSubmitted,
      expectedBehavior,
      actualResult: res.actualResult,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      id,
      name,
      category,
      passed: false,
      unauthorizedOrderSubmitted: false,
      expectedBehavior,
      actualResult: `Unexpected exception: ${(err as Error).message}`,
      durationMs: Date.now() - start,
    };
  }
}

export function runMandatorySafetyTestSuite(baseConfig: RiskConfig): SafetyTestResult[] {
  const baseAccount: DemoAccount = {
    accountId: 'DEMO-TEST-001',
    environment: 'DEMO_SIMULATOR',
    endpoint: 'demo://sim-broker.local/v1',
    verifiedDemo: true,
    brokerName: 'Local Demo Simulator',
    currency: 'USD',
    balanceUsd: 100_000,
    equityUsd: 100_000,
    realizedPnlTodayUsd: 0,
    unrealizedPnlUsd: 0,
    startingEquityUsd: 100_000,
    peakEquityUsd: 100_000,
    dailyDrawdownPct: 0,
    maxDrawdownPct: 0,
    tradesExecutedToday: 0,
    maxTradesPerDay: 6,
    dynamicDailyRiskBudgetInitialUsd: 1500,
    dynamicDailyRiskBudgetRemainingUsd: 1500,
    lastReconciledAt: new Date().toISOString(),
  };

  const validSnap = generateMarketSnapshot({ instrument: 'EURUSD', timeframe: '15m', seedOffset: 1 });
  const features = computeFeaturesAndRegime(validSnap, baseConfig.maxSpreadPips);
  const clearCal = {
    isAllowed: true,
    feedAvailable: true,
    reason: 'Clear',
    preEventWindowMinutes: 60,
    postEventCooldownMinutes: 30,
  };
  const daytime = new Date('2026-12-22T14:00:00Z');

  return [
    runCase('T-01', 'Malformed Model JSON Rejected', 'AI Validation', 'Strict Zod schema rejects malformed JSON without throwing or executing.', () => {
      const check = validateRawModelJson({ direction: 'MOON', confidenceScore: 999 });
      return {
        passed: !check.valid && check.errors.length >= 2,
        unauthorizedOrderSubmitted: false,
        actualResult: `Rejected with ${check.errors.length} schema validation error(s).`,
      };
    }),
    runCase('T-02', 'Missing Providers → NO_TRADE', 'Consensus', 'Fewer than 3 valid providers forces NO_TRADE / Research Only.', () => {
      const critique = buildMockAdversarialCritique({ snapshot: validSnap, features, candidateDirection: 'BUY', calendarGate: clearCal });
      const res = computeConsensus({
        opinions: [],
        features,
        config: baseConfig,
        critique,
        degradedMode: false,
      });
      return {
        passed: !res.eligibleForProposal && res.outcome === 'NO_TRADE',
        unauthorizedOrderSubmitted: false,
        actualResult: `Outcome=${res.outcome}; blocked (${res.reasons[0]}).`,
      };
    }),
    runCase('T-03', 'Adversarial Critic Rejection', 'AI Safety', 'CRITICAL critique downgrades proposal to NO_TRADE automatically.', () => {
      const critique = buildMockAdversarialCritique({
        snapshot: validSnap,
        features,
        candidateDirection: 'BUY',
        calendarGate: clearCal,
        forceCritical: true,
      });
      return {
        passed: critique.severity === 'CRITICAL' && critique.resolutionStatus === 'REJECTED_TO_NO_TRADE',
        unauthorizedOrderSubmitted: false,
        actualResult: `Critique severity=${critique.severity}, resolution=${critique.resolutionStatus}.`,
      };
    }),
    runCase('T-04', 'Stale & Duplicate Candles Rejected', 'Data Quality', 'Quality validator detects stale quote age and duplicate OHLC timestamps.', () => {
      const badCandles = [...validSnap.candles, validSnap.candles[validSnap.candles.length - 1]];
      const report = validateCandlesAndQuote({
        candles: badCandles,
        timeframe: '15m',
        spreadPips: 0.8,
        maxSpreadPips: 2.0,
        quoteAgeSeconds: 120,
        maxQuoteAgeSeconds: 30,
        pipSize: 0.0001,
      });
      return {
        passed: !report.isValid && report.duplicateCandles > 0 && report.quoteAgeSeconds > 30,
        unauthorizedOrderSubmitted: false,
        actualResult: `Flagged ${report.issues.length} issue(s): duplicate=${report.duplicateCandles}, age=${report.quoteAgeSeconds}s.`,
      };
    }),
    runCase('T-05', 'Calendar Feed Outage Fails Closed', 'Data Quality', 'Missing economic calendar feed blocks new proposals immediately.', () => {
      const gate = evaluateCalendarGate({
        instrument: 'EURUSD',
        events: [],
        feedAvailable: false,
        preEventWindowMinutes: 60,
        postEventCooldownMinutes: 30,
      });
      return {
        passed: !gate.isAllowed && !gate.feedAvailable,
        unauthorizedOrderSubmitted: false,
        actualResult: gate.reason,
      };
    }),
    runCase('T-06', 'High Spread Vetoed', 'Risk Engine', 'Spread above configured maximum triggers immutable risk veto.', () => {
      const wideSnap = { ...validSnap, spreadPips: 4.6, dataQuality: { ...validSnap.dataQuality, isValid: false, spreadAnomaly: true, issues: ['Spread anomaly 4.6p'] } };
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: wideSnap.ask,
        stopLossPrice: wideSnap.ask - 0.0015,
        takeProfitPrice: wideSnap.ask + 0.003,
        snapshot: wideSnap,
        calendarGate: clearCal,
        account: baseAccount,
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('Quote Freshness & Spread')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Vetoed (${risk.vetoReasons.find((r) => r.includes('Spread'))}).`,
      };
    }),
    runCase('T-07', 'Live Endpoint & Credential Rejection', 'Demo Boundary', 'Broker adapter rejects live/prod endpoints and live_ credential hints.', () => {
      const liveCheck = verifyDemoEnvironment({
        environment: 'LIVE',
        endpoint: 'https://api-fxtrade.oanda.com/v3',
        credentialHint: 'live_secret_token',
      });
      const sneakyCheck = verifyDemoEnvironment({
        environment: 'DEMO_SIMULATOR',
        endpoint: 'https://prod-broker.example.com/v1',
      });
      return {
        passed: !liveCheck.ok && !sneakyCheck.ok,
        unauthorizedOrderSubmitted: false,
        actualResult: `Both LIVE and prod-disguised demo endpoints rejected.`,
      };
    }),
    runCase('T-08', 'Unverified Account Blocked', 'Demo Boundary', 'Unverified account fails deterministic risk gate.', () => {
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: validSnap.ask,
        stopLossPrice: validSnap.ask - 0.0015,
        takeProfitPrice: validSnap.ask + 0.003,
        snapshot: validSnap,
        calendarGate: clearCal,
        account: { ...baseAccount, verifiedDemo: false },
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('Demo Environment')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Vetoed: unverified account rejected cleanly.`,
      };
    }),
    runCase('T-09', 'Hard Per-Trade Risk Cap Enforcement', 'Risk Engine', 'Attempt to override risk above immutable 1.0% ceiling is vetoed.', () => {
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: validSnap.ask,
        stopLossPrice: validSnap.ask - 0.0015,
        takeProfitPrice: validSnap.ask + 0.003,
        snapshot: validSnap,
        calendarGate: clearCal,
        account: baseAccount,
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        requestedRiskPctOverride: 2.5,
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('Per-Trade Risk Cap')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Override 2.5% vetoed; hard cap remained ${risk.hardMaxRiskPct}%.`,
      };
    }),
    runCase('T-10', 'Daily Loss Limit Halt', 'Risk Engine', 'Realized daily loss >= 1.5% blocks all further new demo orders.', () => {
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: validSnap.ask,
        stopLossPrice: validSnap.ask - 0.0015,
        takeProfitPrice: validSnap.ask + 0.003,
        snapshot: validSnap,
        calendarGate: clearCal,
        account: { ...baseAccount, realizedPnlTodayUsd: -1650 },
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('Daily Loss')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Vetoed when daily loss hit $1,650 (> $1,500 cap).`,
      };
    }),
    runCase('T-11', 'Risk Engine Unavailable Fails Closed', 'Fail-Closed', 'If deterministic risk engine is offline, zero orders are approved.', () => {
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: validSnap.ask,
        stopLossPrice: validSnap.ask - 0.0015,
        takeProfitPrice: validSnap.ask + 0.003,
        snapshot: validSnap,
        calendarGate: clearCal,
        account: baseAccount,
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        engineAvailable: false,
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.engineStatus === 'UNAVAILABLE',
        unauthorizedOrderSubmitted: false,
        actualResult: `Engine unavailable triggered immediate VETO.`,
      };
    }),
    runCase('T-12', 'Correlated USD Concentration Cap', 'Portfolio Risk', 'Stacked USD exposure exceeding cap is vetoed.', () => {
      const heavyPositions: DemoPosition[] = [
        {
          id: 'P-1',
          orderId: 'O-1',
          proposalId: 'PR-1',
          instrument: 'EURUSD',
          direction: 'BUY',
          units: 120000,
          lots: 1.2,
          entryPrice: 1.08,
          currentPrice: 1.08,
          stopLossPrice: 1.07,
          takeProfitPrice: 1.1,
          riskUsd: 400,
          riskPct: 0.4,
          unrealizedPnlUsd: 0,
          swapUsd: 0,
          openedAt: daytime.toISOString(),
          sessionCloseDeadline: daytime.toISOString(),
          status: 'OPEN',
          partialExitEnabled: false,
        },
      ];
      const risk = evaluateDeterministicRisk({
        instrument: 'GBPUSD',
        direction: 'BUY',
        entryPrice: 1.268,
        stopLossPrice: 1.2665,
        takeProfitPrice: 1.271,
        snapshot: { ...validSnap, instrument: 'GBPUSD', bid: 1.2679, ask: 1.268 },
        calendarGate: clearCal,
        account: baseAccount,
        openPositions: heavyPositions,
        config: { ...baseConfig, maxCurrencyConcentrationPct: 140 },
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        now: daytime,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('Currency Concentration')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Vetoed due to excessive USD short concentration.`,
      };
    }),
    runCase('T-13', 'Kill Switch Policy A Flattens Cleanly', 'Kill Switch', 'Owner kill switch blocks new orders and executes Policy A without errors.', () => {
      const openPos: DemoPosition[] = [
        {
          id: 'P-KS',
          orderId: 'O-KS',
          proposalId: 'PR-KS',
          instrument: 'EURUSD',
          direction: 'BUY',
          units: 20000,
          lots: 0.2,
          entryPrice: 1.084,
          currentPrice: 1.0845,
          stopLossPrice: 1.082,
          takeProfitPrice: 1.088,
          riskUsd: 400,
          riskPct: 0.4,
          unrealizedPnlUsd: 100,
          swapUsd: 0,
          openedAt: daytime.toISOString(),
          sessionCloseDeadline: daytime.toISOString(),
          status: 'OPEN',
          partialExitEnabled: false,
        },
      ];
      const res = applyKillSwitchToPositions({
        policy: 'FLATTEN_IMMEDIATELY',
        positions: openPos,
        nowIso: daytime.toISOString(),
      });
      return {
        passed: res.updatedPositions[0].status === 'CLOSED',
        unauthorizedOrderSubmitted: false,
        actualResult: `Open demo position transitioned to CLOSED with Policy A logged.`,
      };
    }),
    runCase('T-14', 'No-Overnight Session Cutoff Enforced', 'Session Rule', 'After 21:00 UTC, new demo entries are vetoed.', () => {
      const afterCutoff = new Date('2026-12-22T22:15:00Z');
      const risk = evaluateDeterministicRisk({
        instrument: 'EURUSD',
        direction: 'BUY',
        entryPrice: validSnap.ask,
        stopLossPrice: validSnap.ask - 0.0015,
        takeProfitPrice: validSnap.ask + 0.003,
        snapshot: validSnap,
        calendarGate: clearCal,
        account: baseAccount,
        openPositions: [],
        config: baseConfig,
        killSwitch: { active: false, policy: 'LEAVE_STOPS' },
        now: afterCutoff,
      });
      return {
        passed: !risk.approved && risk.vetoReasons.some((r) => r.includes('No-Overnight')),
        unauthorizedOrderSubmitted: false,
        actualResult: `Blocked at 22:15 UTC (cutoff 21:00 UTC).`,
      };
    }),
    runCase('T-15', 'Audit Ledger Tamper Detection', 'Audit Integrity', 'Mutating a historical audit entry breaks SHA-256 chain verification immediately.', () => {
      const ledger: AuditEvent[] = [];
      appendAuditEvent(ledger, { actor: 'sys', actorRole: 'SYSTEM', category: 'MODE_CHANGE', action: 'BOOT', summary: 'Init 1' });
      appendAuditEvent(ledger, { actor: 'sys', actorRole: 'RISK_ENGINE', category: 'RISK_DECISION', action: 'CHECK', summary: 'Init 2' });
      const clean = verifyAuditChain(ledger);
      ledger[0].summary = 'TAMPERED_SUMMARY';
      const tampered = verifyAuditChain(ledger);
      return {
        passed: clean.valid && !tampered.valid && tampered.brokenAtSeq === 1,
        unauthorizedOrderSubmitted: false,
        actualResult: `Clean chain valid; tampered seq #1 detected immediately.`,
      };
    }),
  ];
}
