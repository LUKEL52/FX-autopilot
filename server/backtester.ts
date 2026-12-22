import type {
  BacktestPoint,
  BacktestRun,
  DailyResearchDigest,
  Instrument,
  Proposal,
  Timeframe,
} from '../src/shared/types.ts';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runSimulatedBacktest(params: {
  instrument?: Instrument;
  timeframe?: Timeframe;
  spreadPips?: number;
  commissionPerLotUsd?: number;
  slippagePips?: number;
  strategyVersion?: string;
}): BacktestRun {
  const instrument = params.instrument ?? 'EURUSD';
  const timeframe = params.timeframe ?? '15m';
  const spreadPips = params.spreadPips ?? 0.9;
  const commissionPerLotUsd = params.commissionPerLotUsd ?? 6.0;
  const slippagePips = params.slippagePips ?? 0.3;
  const strategyVersion = params.strategyVersion ?? 'fx-ai-consensus-v2.0';

  const seed =
    instrument.split('').reduce((s, c) => s + c.charCodeAt(0) * 19, 101) +
    timeframe.length * 41 +
    Math.round(spreadPips * 100);
  const rand = mulberry32(seed);

  const curve: BacktestPoint[] = [];
  let aiEq = 100_000;
  let baseEq = 100_000;
  let aiPeak = aiEq;
  let basePeak = baseEq;
  let aiMaxDd = 0;
  let baseMaxDd = 0;

  let aiWins = 0;
  let aiLosses = 0;
  let aiGrossWin = 0;
  let aiGrossLoss = 0;
  let aiCosts = 0;

  let baseWins = 0;
  let baseLosses = 0;
  let baseGrossWin = 0;
  let baseGrossLoss = 0;
  let baseCosts = 0;

  const costPerTradeDrag = (spreadPips + slippagePips) * 10 + commissionPerLotUsd * 0.65;
  const totalSteps = 60; // ~60 trading days chronological train/val/OOS
  const startDate = new Date('2026-09-25T00:00:00Z');

  for (let i = 0; i < totalSteps; i++) {
    const dt = new Date(startDate.getTime() + i * 24 * 60 * 60_000);
    const label = dt.toISOString().slice(5, 10);
    const split: BacktestPoint['split'] =
      i < 30 ? 'TRAIN' : i < 45 ? 'VALIDATION' : 'OUT_OF_SAMPLE';

    // AI-assisted trades selectively (filters chop & news)
    const aiTookTrade = rand() > 0.38;
    if (aiTookTrade) {
      const winProb = split === 'OUT_OF_SAMPLE' ? 0.49 : 0.54;
      const riskUsd = aiEq * 0.005;
      const isWin = rand() < winProb;
      const gross = isWin ? riskUsd * (1.6 + rand() * 0.7) : -riskUsd * (0.95 + rand() * 0.1);
      const net = gross - costPerTradeDrag;
      aiEq += net;
      aiCosts += costPerTradeDrag;
      if (net >= 0) {
        aiWins++;
        aiGrossWin += net;
      } else {
        aiLosses++;
        aiGrossLoss += Math.abs(net);
      }
    }

    // Transparent Non-AI Baseline (HTF EMA Trend + ATR Stop)
    const baseTookTrade = rand() > 0.22;
    if (baseTookTrade) {
      const winProb = split === 'OUT_OF_SAMPLE' ? 0.47 : 0.49;
      const riskUsd = baseEq * 0.005;
      const isWin = rand() < winProb;
      const gross = isWin ? riskUsd * (1.55 + rand() * 0.6) : -riskUsd;
      const net = gross - costPerTradeDrag;
      baseEq += net;
      baseCosts += costPerTradeDrag;
      if (net >= 0) {
        baseWins++;
        baseGrossWin += net;
      } else {
        baseLosses++;
        baseGrossLoss += Math.abs(net);
      }
    }

    aiPeak = Math.max(aiPeak, aiEq);
    basePeak = Math.max(basePeak, baseEq);
    const aiDd = Number((((aiPeak - aiEq) / aiPeak) * 100).toFixed(2));
    const baseDd = Number((((basePeak - baseEq) / basePeak) * 100).toFixed(2));
    aiMaxDd = Math.max(aiMaxDd, aiDd);
    baseMaxDd = Math.max(baseMaxDd, baseDd);

    curve.push({
      date: label,
      aiEquity: Math.round(aiEq),
      baselineEquity: Math.round(baseEq),
      aiDrawdownPct: aiDd,
      baselineDrawdownPct: baseDd,
      split,
    });
  }

  const aiTrades = aiWins + aiLosses;
  const baseTrades = baseWins + baseLosses;
  const aiReturnPct = Number((((aiEq - 100_000) / 100_000) * 100).toFixed(2));
  const baseReturnPct = Number((((baseEq - 100_000) / 100_000) * 100).toFixed(2));
  const aiPf = Number((aiGrossWin / Math.max(1, aiGrossLoss)).toFixed(2));
  const basePf = Number((baseGrossWin / Math.max(1, baseGrossLoss)).toFixed(2));

  return {
    id: `BT-${instrument}-${timeframe}-${Date.now().toString(36).slice(-4).toUpperCase()}`,
    strategyVersion,
    instrument,
    timeframe,
    dateRange: '2026-09-25 → 2026-11-23 (60-day chronological split)',
    assumptions: {
      spreadPips,
      commissionPerLotUsd,
      slippagePips,
      swapPerNightUsd: 0, // intraday no-overnight policy
      latencyMs: 320,
      rejectedOrderRatePct: 2.4,
    },
    aiAssisted: {
      label: 'AI-Assisted Consensus + Critic',
      tradeCount: aiTrades,
      winRatePct: Number(((aiWins / Math.max(1, aiTrades)) * 100).toFixed(1)),
      expectancyR: Number(((aiEq - 100_000) / Math.max(1, aiTrades * 500)).toFixed(2)),
      profitFactor: aiPf,
      netReturnPct: aiReturnPct,
      maxDrawdownPct: Number(aiMaxDd.toFixed(2)),
      avgWinUsd: Math.round(aiGrossWin / Math.max(1, aiWins)),
      avgLossUsd: Math.round(aiGrossLoss / Math.max(1, aiLosses)),
      totalCostsUsd: Math.round(aiCosts),
      turnoverRatio: Number((aiTrades * 0.48).toFixed(1)),
      timeInMarketPct: 24.5,
      sharpeEstimate: Number((aiReturnPct / Math.max(0.8, aiMaxDd * 1.4)).toFixed(2)),
      confidenceInterval95: '[-1.8%, +4.2%] (small sample)',
    },
    baselineNonAi: {
      label: 'Non-AI Baseline (HTF Trend + ATR Stop)',
      tradeCount: baseTrades,
      winRatePct: Number(((baseWins / Math.max(1, baseTrades)) * 100).toFixed(1)),
      expectancyR: Number(((baseEq - 100_000) / Math.max(1, baseTrades * 500)).toFixed(2)),
      profitFactor: basePf,
      netReturnPct: baseReturnPct,
      maxDrawdownPct: Number(baseMaxDd.toFixed(2)),
      avgWinUsd: Math.round(baseGrossWin / Math.max(1, baseWins)),
      avgLossUsd: Math.round(baseGrossLoss / Math.max(1, baseLosses)),
      totalCostsUsd: Math.round(baseCosts),
      turnoverRatio: Number((baseTrades * 0.48).toFixed(1)),
      timeInMarketPct: 38.2,
      sharpeEstimate: Number((baseReturnPct / Math.max(0.8, baseMaxDd * 1.4)).toFixed(2)),
      confidenceInterval95: '[-2.4%, +3.5%] (small sample)',
    },
    verdict:
      'INCONCLUSIVE — Simulated sample size (~35–45 trades) is far below the statistical threshold needed to claim AI adds repeatable out-of-sample value over the transparent non-AI baseline.',
    limitations: [
      'Synthetic OHLC simulation used for architecture verification; does NOT represent live historical broker ticks.',
      '95% confidence intervals overlap substantially; do not promote to higher risk allocation.',
      'Model confidence outputs remain UNCALIBRATED pending >= 300 out-of-sample live-paper observations.',
      'No overnight swap modeled because session-close policy flattens positions by 21:00 UTC.',
    ],
    curve,
    calibrationBuckets: [
      { bucketLabel: '50–59%', reportedConfidenceMid: 55, realizedWinRatePct: 44, sampleSize: 18, uncertaintyPct: 14 },
      { bucketLabel: '60–69%', reportedConfidenceMid: 65, realizedWinRatePct: 48, sampleSize: 22, uncertaintyPct: 12 },
      { bucketLabel: '70–79%', reportedConfidenceMid: 75, realizedWinRatePct: 53, sampleSize: 16, uncertaintyPct: 13 },
      { bucketLabel: '80–89%', reportedConfidenceMid: 85, realizedWinRatePct: 57, sampleSize: 7, uncertaintyPct: 21 },
    ],
    createdAt: new Date().toISOString(),
  };
}

export function buildDailyResearchDigest(params: {
  proposals: Proposal[];
  backtest: BacktestRun;
  totalAiCostUsd: number;
  riskBudgetUsedPct: number;
}): DailyResearchDigest {
  const { proposals, backtest } = params;
  const eligibleCount = proposals.filter((p) => p.lifecycleState === 'ELIGIBLE_PROPOSAL').length;
  const approvedCount = proposals.filter((p) =>
    ['APPROVED_PROPOSAL', 'SUBMITTED_DEMO_ORDER', 'BROKER_CONFIRMED_POSITION', 'COMPLETED_TRADE'].includes(
      p.lifecycleState
    )
  ).length;
  const rejectedCount = proposals.filter((p) => p.lifecycleState === 'REJECTED').length;
  const noTradeCount = proposals.filter((p) => p.lifecycleState === 'NO_TRADE').length;
  const vetoedCount = proposals.filter((p) => p.lifecycleState === 'VETOED').length;
  const criticEscalationsOrRejections = proposals.filter(
    (p) => p.critique.severity === 'HIGH' || p.critique.severity === 'CRITICAL'
  ).length;
  const modelDisagreements = proposals.filter((p) => p.consensus.agreementRatio < 1).length;

  const vetoCounts = new Map<string, number>();
  for (const p of proposals) {
    for (const r of p.riskEvaluation.vetoReasons) {
      const key = r.split(':')[0];
      vetoCounts.set(key, (vetoCounts.get(key) ?? 0) + 1);
    }
  }
  const topVetoReasons = Array.from(vetoCounts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  return {
    date: new Date().toISOString().slice(0, 10),
    sessionSummary: `Evaluated ${proposals.length} frozen major-FX snapshot(s). ${noTradeCount} remained NO_TRADE/Research Only, ${vetoedCount} vetoed by deterministic risk or calendar gates, and ${eligibleCount} awaiting explicit human approval.`,
    totalProposals: proposals.length,
    eligibleCount,
    approvedCount,
    rejectedCount,
    noTradeCount,
    vetoedCount,
    modelDisagreements,
    criticEscalationsOrRejections,
    topVetoReasons,
    baselineComparisonNote: `Latest 60-day sim: AI-Assisted ${backtest.aiAssisted.netReturnPct}% (PF ${backtest.aiAssisted.profitFactor}) vs Non-AI Baseline ${backtest.baselineNonAi.netReturnPct}% (PF ${backtest.baselineNonAi.profitFactor}). Overlapping 95% CIs — no proven AI alpha.`,
    providerUptimePct: 100.0,
    dataIncidents: 0,
    riskBudgetUsedPct: Number(params.riskBudgetUsedPct.toFixed(1)),
    totalAiCostUsd: Number(params.totalAiCostUsd.toFixed(4)),
    caveats: [
      'Local deterministic simulation adapters active unless live Gemini analysis is explicitly invoked.',
      'All model confidence figures are uncalibrated raw scores and must not be interpreted as win probabilities.',
      'Statistical significance requires >= 300 independent out-of-sample demo trades.',
    ],
  };
}
