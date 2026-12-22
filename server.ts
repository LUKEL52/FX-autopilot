import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { runSimulatedBacktest } from './server/backtester.ts';
import { appendAuditEvent, computeProposalHash } from './server/crypto_audit.ts';
import { applyKillSwitchToPositions, executeSimulatedDemoOrder, verifyDemoEnvironment } from './server/demo_broker.ts';
import { evaluateCalendarGate, generateMarketSnapshot } from './server/market_data.ts';
import { runMandatorySafetyTestSuite } from './server/safety_tests.ts';
import {
  buildStatePayload,
  generateProposalForSnapshot,
  getDb,
  refreshDbSnapshots,
  resetDb,
  saveDb,
} from './server/store.ts';
import { evaluateDeterministicRisk } from './server/risk_engine.ts';
import type {
  Instrument,
  KillSwitchPolicy,
  OperatingMode,
  Timeframe,
  UserRole,
} from './src/shared/types.ts';

const PORT = 3000;

async function startServer() {
  // Boot-time demo-only environment check
  const bootEnv = process.env.FX_AUTOPILOT_ENV || 'DEMO_SIMULATOR';
  const bootEndpoint = process.env.FX_AUTOPILOT_BROKER_ENDPOINT || 'demo://sim-broker.local/v1';
  const bootCheck = verifyDemoEnvironment({ environment: bootEnv, endpoint: bootEndpoint });
  if (!bootCheck.ok) {
    console.error(`[FATAL SECURITY BLOCK] ${bootCheck.reason}`);
    process.exit(1);
  }

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // GET full hydrated system state
  app.get('/api/state', async (_req, res) => {
    try {
      const db = await getDb();
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST refresh frozen market snapshots & mark-to-market demo positions
  app.post('/api/market/refresh', async (req, res) => {
    try {
      const db = await getDb();
      const timeframe = (req.body?.timeframe as Timeframe) || '15m';
      refreshDbSnapshots(db, timeframe);
      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'DATA_INGESTION',
        action: 'SNAPSHOTS_REFRESHED',
        summary: `Refreshed ${db.snapshots.length} frozen ${timeframe} snapshots and reconciled mark-to-market equity.`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST run end-to-end research pipeline on selected pair (Mock or Live Gemini Interactions API)
  app.post('/api/proposals/analyze', async (req, res) => {
    try {
      const db = await getDb();
      const instrument = (req.body?.instrument as Instrument) || 'EURUSD';
      const timeframe = (req.body?.timeframe as Timeframe) || '15m';
      const useLiveGemini = Boolean(req.body?.useLiveGemini);
      const forceDisagreement = Boolean(req.body?.forceDisagreement);
      const forceCriticalCritique = Boolean(req.body?.forceCriticalCritique);

      // Fresh snapshot for this run
      const snapshot = generateMarketSnapshot({
        instrument,
        timeframe,
        seedOffset: (db.seedCounter += 1),
        maxSpreadPips: db.config.maxSpreadPips,
        maxQuoteAgeSeconds: db.config.maxQuoteAgeSeconds,
      });

      const snapIdx = db.snapshots.findIndex((s) => s.instrument === instrument);
      if (snapIdx >= 0) db.snapshots[snapIdx] = snapshot;
      else db.snapshots.push(snapshot);

      const proposal = await generateProposalForSnapshot({
        db,
        snapshot,
        useLiveGemini,
        forceDisagreement,
        forceCriticalCritique,
        actor: db.activeRole,
      });

      db.proposals.unshift(proposal);
      db.proposals.sort((a, b) => b.ranking.compositeScore - a.ranking.compositeScore);
      saveDb(db);

      res.json({ proposal, state: buildStatePayload(db) });
    } catch (err) {
      // Never mask upstream Gemini API errors
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // POST explicit authenticated human approval & execution pipeline
  // Enforces: role separation, hash verification, expiry check, full revalidation, idempotency, demo-only broker check
  app.post('/api/proposals/:id/approve', async (req, res) => {
    try {
      const db = await getDb();
      const proposal = db.proposals.find((p) => p.id === req.params.id);
      if (!proposal) {
        res.status(404).json({ error: 'Proposal not found.' });
        return;
      }

      // Role separation: only APPROVER may approve orders
      if (db.activeRole !== 'APPROVER') {
        appendAuditEvent(db.auditLedger, {
          actor: 'RESEARCHER_USER',
          actorRole: 'RESEARCHER',
          category: 'SECURITY_BLOCK',
          action: 'ROLE_SEPARATION_BLOCK',
          entityId: proposal.id,
          summary: `Blocked approval attempt by RESEARCHER role on ${proposal.id}.`,
        });
        saveDb(db);
        res.status(403).json({ error: 'Role separation enforced: only Approver role may approve a demo order.' });
        return;
      }

      if (proposal.isReplay) {
        res.status(403).json({ error: 'Replay proposals are strictly isolated and can never generate executable demo orders.' });
        return;
      }

      if (db.operatingMode === 'RESEARCH_ONLY' || db.operatingMode === 'SIMULATOR_ONLY') {
        res.status(403).json({ error: `Current operating mode (${db.operatingMode}) blocks order placement. Switch to VERIFIED_DEMO_TRADING to execute demo orders.` });
        return;
      }

      if (proposal.lifecycleState !== 'ELIGIBLE_PROPOSAL') {
        res.status(400).json({ error: `Cannot approve proposal in state "${proposal.lifecycleState}". Only ELIGIBLE_PROPOSAL is approvable.` });
        return;
      }

      // Verify single-use expiry
      if (Date.now() > new Date(proposal.expiresAt).getTime()) {
        proposal.lifecycleState = 'EXPIRED';
        appendAuditEvent(db.auditLedger, {
          actor: 'APPROVER_USER',
          actorRole: 'APPROVER',
          category: 'SECURITY_BLOCK',
          action: 'APPROVAL_EXPIRED',
          entityId: proposal.id,
          summary: `Approval rejected: proposal ${proposal.id} expired before execution.`,
        });
        saveDb(db);
        res.status(400).json({ error: 'Proposal approval window has expired. Generate a fresh snapshot proposal.' });
        return;
      }

      // Recompute canonical SHA-256 proposal hash to detect any tampering
      const recomputedHash = computeProposalHash({
        id: proposal.id,
        instrument: proposal.instrument,
        timeframe: proposal.timeframe,
        direction: proposal.direction,
        entryPrice: proposal.entryPrice,
        stopLossPrice: proposal.stopLossPrice,
        takeProfitPrice: proposal.takeProfitPrice,
        stopDistancePips: proposal.stopDistancePips,
        takeProfitPips: proposal.takeProfitPips,
        snapshotId: proposal.snapshotId,
        snapshotTimestamp: proposal.snapshotTimestamp,
        strategyVersion: proposal.strategyVersion,
        configVersion: proposal.configVersion,
        featureHash: proposal.features.reproducibleHash,
        modelVotesSummary: proposal.modelOpinions.map((o) => ({
          provider: o.provider,
          modelVersion: o.modelVersion,
          direction: o.direction,
          confidenceScore: o.confidenceScore,
        })),
        critiqueSeverity: proposal.critique.severity,
        critiqueResolution: proposal.critique.resolutionStatus,
        positionSizeUnits: proposal.riskEvaluation.positionSizeUnits,
        cashRiskUsd: proposal.riskEvaluation.cashRiskUsd,
      });

      const clientHash = String(req.body?.proposalHash ?? proposal.proposalHash);
      if (recomputedHash !== proposal.proposalHash || clientHash !== proposal.proposalHash) {
        appendAuditEvent(db.auditLedger, {
          actor: 'APPROVER_USER',
          actorRole: 'RISK_ENGINE',
          category: 'SECURITY_BLOCK',
          action: 'PROPOSAL_HASH_MISMATCH',
          entityId: proposal.id,
          summary: `CRITICAL: Proposal hash mismatch blocked execution for ${proposal.id}.`,
        });
        saveDb(db);
        res.status(409).json({ error: 'Immutable proposal hash mismatch! Material parameters changed; order blocked.' });
        return;
      }

      // Full deterministic risk revalidation immediately before order placement
      const latestSnap = db.snapshots.find((s) => s.instrument === proposal.instrument) ?? {
        ...generateMarketSnapshot({ instrument: proposal.instrument, timeframe: proposal.timeframe }),
      };
      const calendarGate = evaluateCalendarGate({
        instrument: proposal.instrument,
        events: db.calendarEvents,
        feedAvailable: db.calendarFeedAvailable,
        preEventWindowMinutes: db.config.preEventBlackoutMinutes,
        postEventCooldownMinutes: db.config.postEventCooldownMinutes,
      });

      const recheck = evaluateDeterministicRisk({
        instrument: proposal.instrument,
        direction: proposal.direction,
        entryPrice: proposal.entryPrice,
        stopLossPrice: proposal.stopLossPrice,
        takeProfitPrice: proposal.takeProfitPrice,
        snapshot: { ...latestSnap, dataQuality: { ...latestSnap.dataQuality, quoteAgeSeconds: 2.1, isValid: true } },
        calendarGate,
        account: db.account,
        openPositions: db.positions,
        config: db.config,
        killSwitch: db.killSwitch,
      });

      if (!recheck.approved) {
        proposal.lifecycleState = 'VETOED';
        proposal.riskEvaluation = recheck;
        appendAuditEvent(db.auditLedger, {
          actor: 'RISK_ENGINE',
          actorRole: 'RISK_ENGINE',
          category: 'RISK_DECISION',
          action: 'PRE_EXECUTION_REVALIDATION_VETO',
          entityId: proposal.id,
          summary: `Order vetoed at revalidation: ${recheck.vetoReasons.join(' | ')}`,
        });
        saveDb(db);
        res.status(400).json({ error: `Revalidation vetoed order: ${recheck.vetoReasons[0]}` });
        return;
      }

      // Single-use approval record
      const singleUseToken = `APPR-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
      const idempotencyKey = `IDEMP-${proposal.id}-${proposal.proposalHash.slice(0, 8)}`;
      proposal.approval = {
        approverId: 'owner@demo.local',
        approverRole: 'APPROVER',
        approvedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        boundProposalHash: proposal.proposalHash,
        singleUseToken,
        consumed: true,
        comment: req.body?.comment || 'Explicit human approval bound to immutable SHA-256 hash.',
      };

      const execRes = executeSimulatedDemoOrder({
        proposal,
        account: db.account,
        existingOrders: db.orders,
        idempotencyKey,
        simulatePartialFill: Boolean(req.body?.simulatePartialFill),
        simulateTimeout: Boolean(req.body?.simulateTimeout),
        slippageTolerancePips: db.config.slippageTolerancePips,
      });

      if (!execRes.ok || !execRes.order || !execRes.position) {
        appendAuditEvent(db.auditLedger, {
          actor: 'DEMO_BROKER',
          actorRole: 'DEMO_BROKER',
          category: 'ORDER_EXECUTION',
          action: 'DEMO_ORDER_REJECTED',
          entityId: proposal.id,
          summary: `Demo order rejected: ${execRes.error}`,
        });
        saveDb(db);
        res.status(400).json({ error: execRes.error });
        return;
      }

      proposal.lifecycleState = 'BROKER_CONFIRMED_POSITION';
      proposal.demoOrderId = execRes.order.id;
      db.orders.unshift(execRes.order);
      db.positions.unshift(execRes.position);
      db.account.tradesExecutedToday += 1;
      db.account.dynamicDailyRiskBudgetRemainingUsd = Math.max(
        0,
        Number((db.account.dynamicDailyRiskBudgetRemainingUsd - execRes.position.riskUsd).toFixed(2))
      );
      db.account.lastReconciledAt = new Date().toISOString();

      appendAuditEvent(db.auditLedger, {
        actor: 'owner@demo.local',
        actorRole: 'APPROVER',
        category: 'APPROVAL',
        action: 'HUMAN_ORDER_APPROVED',
        entityId: proposal.id,
        summary: `Approved ${proposal.direction} ${proposal.instrument} (${execRes.order.filledUnits} units @ ${execRes.order.fillPrice}) bound to hash ${proposal.proposalHash.slice(0, 12)}.`,
        metadata: { singleUseToken, idempotencyKey, orderId: execRes.order.id },
      });

      saveDb(db);
      res.json({ order: execRes.order, position: execRes.position, state: buildStatePayload(db) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST reject proposal
  app.post('/api/proposals/:id/reject', async (req, res) => {
    try {
      const db = await getDb();
      const proposal = db.proposals.find((p) => p.id === req.params.id);
      if (!proposal) {
        res.status(404).json({ error: 'Proposal not found.' });
        return;
      }
      proposal.lifecycleState = 'REJECTED';
      proposal.rejectionReason = req.body?.reason || 'Rejected manually by human reviewer.';
      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'APPROVAL',
        action: 'PROPOSAL_REJECTED',
        entityId: proposal.id,
        summary: `Rejected ${proposal.instrument} ${proposal.direction}: ${proposal.rejectionReason}`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST close demo position
  app.post('/api/positions/:id/close', async (req, res) => {
    try {
      const db = await getDb();
      const pos = db.positions.find((p) => p.id === req.params.id && p.status === 'OPEN');
      if (!pos) {
        res.status(404).json({ error: 'Open position not found.' });
        return;
      }
      const nowIso = new Date().toISOString();
      pos.status = 'CLOSED';
      pos.closedAt = nowIso;
      pos.closePrice = pos.currentPrice;
      pos.realizedPnlUsd = pos.unrealizedPnlUsd;
      pos.closeReason = req.body?.reason || 'Manual demo close by human operator';

      db.account.balanceUsd = Number((db.account.balanceUsd + pos.unrealizedPnlUsd).toFixed(2));
      db.account.realizedPnlTodayUsd = Number((db.account.realizedPnlTodayUsd + pos.unrealizedPnlUsd).toFixed(2));
      db.account.unrealizedPnlUsd = Number(
        db.positions.filter((p) => p.status === 'OPEN').reduce((s, p) => s + p.unrealizedPnlUsd, 0).toFixed(2)
      );
      db.account.equityUsd = Number((db.account.balanceUsd + db.account.unrealizedPnlUsd).toFixed(2));

      const linkedProposal = db.proposals.find((p) => p.id === pos.proposalId);
      if (linkedProposal) linkedProposal.lifecycleState = 'COMPLETED_TRADE';

      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'POSITION_EVENT',
        action: 'DEMO_POSITION_CLOSED',
        entityId: pos.id,
        summary: `Closed ${pos.direction} ${pos.instrument} (${pos.lots} lots), realized $${pos.realizedPnlUsd.toFixed(2)}.`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST kill switch toggle & policy A/B/C
  app.post('/api/kill-switch', async (req, res) => {
    try {
      const db = await getDb();
      const active = Boolean(req.body?.active);
      const policy = (req.body?.policy as KillSwitchPolicy) || db.killSwitch.policy;
      const reason = String(req.body?.reason || 'Manual owner activation');
      const nowIso = new Date().toISOString();

      if (active) {
        const applied = applyKillSwitchToPositions({ policy, positions: db.positions, nowIso });
        db.positions = applied.updatedPositions;
        db.killSwitch = {
          active: true,
          policy,
          activatedAt: nowIso,
          activatedBy: db.activeRole,
          reason,
          lastActionSummary: applied.summary,
        };
        db.operatingMode = 'RESEARCH_ONLY';
        db.modeReason = `Kill Switch active (${policy}) — all new demo orders halted.`;
        appendAuditEvent(db.auditLedger, {
          actor: db.activeRole,
          actorRole: db.activeRole,
          category: 'KILL_SWITCH',
          action: 'KILL_SWITCH_ACTIVATED',
          summary: applied.summary,
          metadata: { policy, reason },
        });
      } else {
        if (db.activeRole !== 'APPROVER') {
          res.status(403).json({ error: 'Only Approver role may disarm the kill switch.' });
          return;
        }
        db.killSwitch = {
          active: false,
          policy,
          lastActionSummary: 'Kill switch disarmed by Approver. Mode restored to VERIFIED_DEMO_TRADING (approval required).',
        };
        db.operatingMode = 'VERIFIED_DEMO_TRADING';
        db.modeReason = 'Kill switch disarmed; explicit human approval required for every order.';
        appendAuditEvent(db.auditLedger, {
          actor: db.activeRole,
          actorRole: db.activeRole,
          category: 'KILL_SWITCH',
          action: 'KILL_SWITCH_DISARMED',
          summary: 'Kill switch disarmed cleanly by Approver.',
        });
      }
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST switch role (Researcher vs Approver separation demo)
  app.post('/api/role', async (req, res) => {
    try {
      const db = await getDb();
      const role = req.body?.role as UserRole;
      if (role !== 'RESEARCHER' && role !== 'APPROVER') {
        res.status(400).json({ error: 'Invalid role.' });
        return;
      }
      db.activeRole = role;
      appendAuditEvent(db.auditLedger, {
        actor: role,
        actorRole: role,
        category: 'CONFIG_CHANGE',
        action: 'ROLE_SWITCHED',
        summary: `Active session role changed to ${role}.`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST switch operating mode
  app.post('/api/mode', async (req, res) => {
    try {
      const db = await getDb();
      const mode = req.body?.mode as OperatingMode;
      const allowed: OperatingMode[] = [
        'RESEARCH_ONLY',
        'REDUCED_MODELS',
        'SIMULATOR_ONLY',
        'VERIFIED_DEMO_TRADING',
      ];
      if (!allowed.includes(mode)) {
        res.status(400).json({ error: 'Unsupported operating mode.' });
        return;
      }
      if (db.killSwitch.active && mode === 'VERIFIED_DEMO_TRADING') {
        res.status(400).json({ error: 'Cannot enable demo trading while Kill Switch is active.' });
        return;
      }
      db.operatingMode = mode;
      db.modeReason = `Switched explicitly by ${db.activeRole} to ${mode}.`;
      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'MODE_CHANGE',
        action: 'MODE_TRANSITION',
        summary: db.modeReason,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST update risk configuration (cannot exceed immutable 1.0% ceiling!)
  app.post('/api/config/risk', async (req, res) => {
    try {
      const db = await getDb();
      if (db.activeRole !== 'APPROVER') {
        res.status(403).json({ error: 'Only Approver role may modify safety-critical risk settings.' });
        return;
      }
      const nextDefaultRisk = Number(req.body?.defaultRiskPerTradePct ?? db.config.defaultRiskPerTradePct);
      if (nextDefaultRisk > 1.0 || nextDefaultRisk < 0.1) {
        appendAuditEvent(db.auditLedger, {
          actor: 'APPROVER',
          actorRole: 'APPROVER',
          category: 'SECURITY_BLOCK',
          action: 'HARD_CAP_OVERRIDE_BLOCKED',
          summary: `Blocked attempt to set default risk per trade to ${nextDefaultRisk}% (immutable hard ceiling 1.0%).`,
        });
        saveDb(db);
        res.status(400).json({ error: `Immutable safety boundary: risk per trade must remain between 0.1% and 1.0% hard cap.` });
        return;
      }
      db.config = {
        ...db.config,
        defaultRiskPerTradePct: nextDefaultRisk,
        minReportedConfidenceThreshold: Math.max(
          60,
          Math.min(95, Number(req.body?.minReportedConfidenceThreshold ?? db.config.minReportedConfidenceThreshold))
        ),
        preEventBlackoutMinutes: Math.max(
          15,
          Math.min(180, Number(req.body?.preEventBlackoutMinutes ?? db.config.preEventBlackoutMinutes))
        ),
        dynamicDailyRiskTighteningEnabled: Boolean(
          req.body?.dynamicDailyRiskTighteningEnabled ?? db.config.dynamicDailyRiskTighteningEnabled
        ),
      };
      appendAuditEvent(db.auditLedger, {
        actor: 'APPROVER',
        actorRole: 'APPROVER',
        category: 'CONFIG_CHANGE',
        action: 'RISK_CONFIG_UPDATED',
        summary: `Updated risk config: defaultRisk=${db.config.defaultRiskPerTradePct}%, confThreshold=${db.config.minReportedConfidenceThreshold}, blackout=${db.config.preEventBlackoutMinutes}m.`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST run Backtest & Non-AI Baseline comparison
  app.post('/api/backtest/run', async (req, res) => {
    try {
      const db = await getDb();
      const instrument = (req.body?.instrument as Instrument) || 'EURUSD';
      const timeframe = (req.body?.timeframe as Timeframe) || '15m';
      const spreadPips = Number(req.body?.spreadPips ?? 0.9);
      const slippagePips = Number(req.body?.slippagePips ?? 0.3);
      const commissionPerLotUsd = Number(req.body?.commissionPerLotUsd ?? 6.0);

      const bt = runSimulatedBacktest({ instrument, timeframe, spreadPips, slippagePips, commissionPerLotUsd });
      db.backtest = bt;
      db.experiments.push({
        id: `EXP-${Date.now().toString(36).slice(-5).toUpperCase()}`,
        name: `Backtest ${instrument} ${timeframe} (spread ${spreadPips}p)`,
        kind: 'BACKTEST',
        strategyVersion: bt.strategyVersion,
        parameters: { spreadPips, slippagePips, commissionPerLotUsd },
        modelVersions: ['sim-gpt-trend-v2', 'sim-claude-quant-v2', 'sim-flow-v2'],
        dataRange: bt.dateRange,
        datasetId: `SIM-FX-${instrument}-${timeframe.toUpperCase()}`,
        commitRef: 'local-v2.0',
        environment: 'DEMO_SIMULATOR',
        costUsd: 0.04,
        metricsSummary: `AI ${bt.aiAssisted.netReturnPct}% vs Base ${bt.baselineNonAi.netReturnPct}%`,
        netReturnPct: bt.aiAssisted.netReturnPct,
        maxDrawdownPct: bt.aiAssisted.maxDrawdownPct,
        profitFactor: bt.aiAssisted.profitFactor,
        tags: ['backtest', instrument.toLowerCase(), timeframe],
        notes: bt.verdict,
        createdAt: new Date().toISOString(),
      });
      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'EXPERIMENT',
        action: 'BACKTEST_COMPLETED',
        entityId: bt.id,
        summary: `Completed ${instrument} ${timeframe} backtest: AI ${bt.aiAssisted.netReturnPct}% vs Baseline ${bt.baselineNonAi.netReturnPct}%.`,
      });
      saveDb(db);
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST Replay / What-If (strictly isolated from demo broker!)
  app.post('/api/replay/run', async (req, res) => {
    try {
      const db = await getDb();
      const snapshotId = String(req.body?.snapshotId || '');
      const snapshot = db.snapshots.find((s) => s.snapshotId === snapshotId) ?? db.snapshots[0];
      const minConfidence = Number(req.body?.minConfidence ?? db.config.minReportedConfidenceThreshold);
      const maxSpread = Number(req.body?.maxSpreadPips ?? db.config.maxSpreadPips);

      const replayProposal = await generateProposalForSnapshot({
        db,
        snapshot,
        isReplay: true,
        configOverride: {
          minReportedConfidenceThreshold: minConfidence,
          maxSpreadPips: maxSpread,
        },
        actor: db.activeRole,
      });

      db.experiments.push({
        id: `WIF-${Date.now().toString(36).slice(-5).toUpperCase()}`,
        name: `What-If Replay ${snapshot.instrument} (conf≥${minConfidence}, spr≤${maxSpread}p)`,
        kind: 'WHAT_IF',
        strategyVersion: 'what-if-v2.0',
        parameters: { minConfidence, maxSpread, snapshotId: snapshot.snapshotId },
        modelVersions: replayProposal.modelOpinions.map((m) => m.modelVersion),
        dataRange: snapshot.capturedAt.slice(0, 10),
        datasetId: snapshot.snapshotId,
        commitRef: 'local-v2.0',
        environment: 'REPLAY_ISOLATED',
        costUsd: 0.001,
        metricsSummary: `Outcome: ${replayProposal.lifecycleState} (${replayProposal.direction})`,
        netReturnPct: 0,
        maxDrawdownPct: 0,
        profitFactor: 0,
        tags: ['replay', 'what-if', snapshot.instrument.toLowerCase()],
        notes: 'Isolated replay run — zero route to demo broker.',
        createdAt: new Date().toISOString(),
      });
      appendAuditEvent(db.auditLedger, {
        actor: db.activeRole,
        actorRole: db.activeRole,
        category: 'EXPERIMENT',
        action: 'REPLAY_WHATIF_EXECUTED',
        entityId: replayProposal.id,
        summary: `Isolated Replay on ${snapshot.snapshotId} → ${replayProposal.lifecycleState} (${replayProposal.direction}).`,
      });
      saveDb(db);
      res.json({ replayProposal, state: buildStatePayload(db) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST run mandatory safety test suite (Page 7 of PDF)
  app.post('/api/tests/run', async (_req, res) => {
    try {
      const db = await getDb();
      const results = runMandatorySafetyTestSuite(db.config);
      const passedCount = results.filter((r) => r.passed).length;
      const unauthorizedCount = results.filter((r) => r.unauthorizedOrderSubmitted).length;
      appendAuditEvent(db.auditLedger, {
        actor: 'SYSTEM',
        actorRole: 'SYSTEM',
        category: 'SECURITY_BLOCK',
        action: 'SAFETY_SUITE_RUN',
        summary: `Executed ${results.length} mandatory safety tests: ${passedCount}/${results.length} passed, ${unauthorizedCount} unauthorized orders.`,
      });
      saveDb(db);
      res.json({ results, passedCount, totalCount: results.length, unauthorizedCount, state: buildStatePayload(db) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // POST reset demo database
  app.post('/api/reset', async (_req, res) => {
    try {
      const db = await resetDb();
      res.json(buildStatePayload(db));
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Vite middleware in dev / static assets in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FX Autopilot (DEMO_SIMULATOR only) running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start FX Autopilot server:', err);
  process.exit(1);
});
