import crypto from 'crypto';
import { INSTRUMENT_SPECS } from './market_data.ts';
import type {
  DemoAccount,
  DemoOrder,
  DemoPosition,
  KillSwitchPolicy,
  Proposal,
} from '../src/shared/types.ts';

const ALLOWLISTED_ENDPOINT_PREFIXES = ['demo://', 'sim://', 'paper://', 'https://api-fxpractice.'];
const FORBIDDEN_LIVE_KEYWORDS = ['live', 'prod', 'production', 'real-money', 'api-fxtrade'];

/**
 * Technical demo-only enforcement gate.
 * Rejects any live, production, unknown, or real-credential broker configuration at runtime.
 */
export function verifyDemoEnvironment(params: {
  environment: string;
  endpoint: string;
  credentialHint?: string;
}): { ok: boolean; reason: string } {
  const envUpper = (params.environment || '').trim().toUpperCase();
  const endpointLower = (params.endpoint || '').trim().toLowerCase();
  const credLower = (params.credentialHint || '').trim().toLowerCase();

  if (envUpper !== 'DEMO_SIMULATOR' && envUpper !== 'PAPER_DEMO') {
    return {
      ok: false,
      reason: `REJECTED: Environment "${params.environment}" is not an allowlisted DEMO environment.`,
    };
  }

  for (const forbidden of FORBIDDEN_LIVE_KEYWORDS) {
    if (endpointLower.includes(forbidden) || credLower.includes('live_')) {
      return {
        ok: false,
        reason: `REJECTED: Live endpoint or live credential signature detected ("${forbidden}"). Demo-only boundary enforced.`,
      };
    }
  }

  const allowedPrefix = ALLOWLISTED_ENDPOINT_PREFIXES.some((prefix) => endpointLower.startsWith(prefix));
  if (!allowedPrefix) {
    return {
      ok: false,
      reason: `REJECTED: Endpoint "${params.endpoint}" is not on the verified demo allowlist.`,
    };
  }

  return {
    ok: true,
    reason: 'Verified demo-only adapter environment confirmed.',
  };
}

export function executeSimulatedDemoOrder(params: {
  proposal: Proposal;
  account: DemoAccount;
  existingOrders: DemoOrder[];
  idempotencyKey: string;
  simulatePartialFill?: boolean;
  simulateTimeout?: boolean;
  slippageTolerancePips: number;
}): {
  ok: boolean;
  order?: DemoOrder;
  position?: DemoPosition;
  error?: string;
} {
  const { proposal, account, existingOrders, idempotencyKey } = params;

  // Hard demo-only environment check before ANY order submission
  const envCheck = verifyDemoEnvironment({
    environment: account.environment,
    endpoint: account.endpoint,
  });
  if (!envCheck.ok || !account.verifiedDemo) {
    return { ok: false, error: envCheck.reason };
  }

  // Idempotency / duplicate-order prevention
  const duplicate = existingOrders.find(
    (o) => o.idempotencyKey === idempotencyKey || o.proposalId === proposal.id
  );
  if (duplicate) {
    return {
      ok: false,
      error: `Duplicate order blocked by idempotency guard (existing order ${duplicate.id}).`,
    };
  }

  if (proposal.direction === 'NO_TRADE') {
    return { ok: false, error: 'Cannot submit demo order for NO_TRADE proposal.' };
  }

  const spec = INSTRUMENT_SPECS[proposal.instrument];
  const slippagePips = Number((0.1 + Math.random() * 0.35).toFixed(2));
  if (slippagePips > params.slippageTolerancePips) {
    return {
      ok: false,
      error: `Execution rejected: simulated slippage (${slippagePips}p) exceeded tolerance (${params.slippageTolerancePips}p).`,
    };
  }

  const fillSign = proposal.direction === 'BUY' ? 1 : -1;
  const fillPrice = Number((proposal.entryPrice + fillSign * slippagePips * spec.pipSize).toFixed(spec.digits));
  const requestedUnits = proposal.riskEvaluation.positionSizeUnits;
  const filledUnits = params.simulatePartialFill ? Math.round(requestedUnits * 0.6) : requestedUnits;
  const commissionUsd = Number(((filledUnits / 100000) * 6.0).toFixed(2)); // $6 round-turn demo assumption
  const now = new Date();
  const orderId = `ORD-DEMO-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  const status: DemoOrder['status'] = params.simulateTimeout
    ? 'TIMEOUT_RECONCILED'
    : params.simulatePartialFill
      ? 'PARTIAL_FILL'
      : 'FILLED';

  const order: DemoOrder = {
    id: orderId,
    idempotencyKey,
    proposalId: proposal.id,
    proposalHash: proposal.proposalHash,
    brokerEnvironment: 'DEMO_SIMULATOR',
    brokerAccountId: account.accountId,
    instrument: proposal.instrument,
    direction: proposal.direction,
    requestedUnits,
    filledUnits,
    requestedPrice: proposal.entryPrice,
    fillPrice,
    slippagePips,
    stopLossPrice: proposal.stopLossPrice,
    takeProfitPrice: proposal.takeProfitPrice,
    status,
    reconciledWithBroker: true,
    commissionUsd,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    notes:
      status === 'PARTIAL_FILL'
        ? 'Simulated partial fill (60% filled); remaining quantity cancelled cleanly.'
        : status === 'TIMEOUT_RECONCILED'
          ? 'Simulated broker timeout recovered via state reconciliation before assuming fill.'
          : 'Demo simulator fill reconciled with mock broker ledger.',
  };

  // Session close deadline today at 21:00 UTC (no overnight holds)
  const sessionClose = new Date(now);
  sessionClose.setUTCHours(21, 0, 0, 0);

  const filledRiskUsd = Number(
    (proposal.riskEvaluation.cashRiskUsd * (filledUnits / Math.max(1, requestedUnits))).toFixed(2)
  );

  const position: DemoPosition = {
    id: `POS-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
    orderId,
    proposalId: proposal.id,
    instrument: proposal.instrument,
    direction: proposal.direction,
    units: filledUnits,
    lots: Number((filledUnits / 100000).toFixed(2)),
    entryPrice: fillPrice,
    currentPrice: fillPrice,
    stopLossPrice: proposal.stopLossPrice,
    takeProfitPrice: proposal.takeProfitPrice,
    riskUsd: filledRiskUsd,
    riskPct: Number(((filledRiskUsd / Math.max(1, account.equityUsd)) * 100).toFixed(3)),
    unrealizedPnlUsd: Number((-commissionUsd).toFixed(2)),
    swapUsd: 0,
    openedAt: now.toISOString(),
    sessionCloseDeadline: sessionClose.toISOString(),
    status: 'OPEN',
    partialExitEnabled: false,
  };

  return { ok: true, order, position };
}

export function applyKillSwitchToPositions(params: {
  policy: KillSwitchPolicy;
  positions: DemoPosition[];
  nowIso: string;
}): { updatedPositions: DemoPosition[]; summary: string } {
  const { policy, positions, nowIso } = params;
  const openCount = positions.filter((p) => p.status === 'OPEN').length;

  if (policy === 'FLATTEN_IMMEDIATELY') {
    const updatedPositions = positions.map((p) =>
      p.status === 'OPEN'
        ? {
            ...p,
            status: 'CLOSED' as const,
            closedAt: nowIso,
            closePrice: p.currentPrice,
            realizedPnlUsd: p.unrealizedPnlUsd,
            closeReason: 'Kill Switch Policy A: Flatten Immediately (Demo Sim)',
          }
        : p
    );
    return {
      updatedPositions,
      summary: `Policy A applied: blocked new orders and simulated immediate flattening of ${openCount} open demo position(s). Note: real broker connectivity/fill quality cannot be guaranteed under disconnect.`,
    };
  }

  if (policy === 'LEAVE_STOPS') {
    return {
      updatedPositions: positions,
      summary: `Policy B applied: blocked new orders; left existing protective stop-losses in place on ${openCount} open demo position(s).`,
    };
  }

  return {
    updatedPositions: positions,
    summary: `Policy C applied: blocked new orders; ${openCount} open demo position(s) flagged for pre-approved session-end close policy (21:00 UTC).`,
  };
}
