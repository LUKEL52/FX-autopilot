import crypto from 'crypto';
import type { AuditEvent, UserRole } from '../src/shared/types.ts';

/**
 * Deterministic canonical JSON serialization (sorted object keys recursively)
 * so identical payloads always yield identical SHA-256 hashes.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const pairs = sortedKeys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  return `{${pairs.join(',')}}`;
}

export function sha256Hex(payload: string): string {
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function computeProposalHash(proposalPayload: {
  id: string;
  instrument: string;
  timeframe: string;
  direction: string;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  stopDistancePips: number;
  takeProfitPips: number;
  snapshotId: string;
  snapshotTimestamp: string;
  strategyVersion: string;
  configVersion: string;
  featureHash: string;
  modelVotesSummary: Array<{ provider: string; modelVersion: string; direction: string; confidenceScore: number }>;
  critiqueSeverity: string;
  critiqueResolution: string;
  positionSizeUnits: number;
  cashRiskUsd: number;
}): string {
  return sha256Hex(canonicalStringify(proposalPayload));
}

export function redactSecrets(input: unknown): unknown {
  if (typeof input === 'string') {
    return input
      .replace(/(api[_-]?key|token|secret|password|bearer)\s*[:=]\s*['"]?[A-Za-z0-9._\-+/=]{8,}['"]?/gi, '$1=[REDACTED]')
      .replace(/sk-[A-Za-z0-9]{16,}/g, '[REDACTED_KEY]')
      .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_KEY]');
  }
  if (Array.isArray(input)) {
    return input.map(redactSecrets);
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (/key|secret|password|token|authorization/i.test(k) && k !== 'tokenUsage' && k !== 'singleUseToken') {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return input;
}

export function appendAuditEvent(
  ledger: AuditEvent[],
  params: {
    actor: string;
    actorRole: UserRole | 'SYSTEM' | 'RISK_ENGINE' | 'DEMO_BROKER';
    category: AuditEvent['category'];
    action: string;
    entityId?: string;
    summary: string;
    metadata?: Record<string, unknown>;
    timestamp?: string;
  }
): AuditEvent {
  const seq = ledger.length + 1;
  const prevHash = ledger.length === 0 ? 'GENESIS_00000000000000000000000000000000' : ledger[ledger.length - 1].entryHash;
  const timestamp = params.timestamp ?? new Date().toISOString();
  const safeMeta = params.metadata ? (redactSecrets(params.metadata) as Record<string, unknown>) : undefined;
  const id = `AUD-${String(seq).padStart(5, '0')}`;

  const hashPayload = canonicalStringify({
    seq,
    id,
    timestamp,
    actor: params.actor,
    actorRole: params.actorRole,
    category: params.category,
    action: params.action,
    entityId: params.entityId ?? null,
    summary: params.summary,
    metadata: safeMeta ?? null,
    prevHash,
  });

  const entryHash = sha256Hex(hashPayload);
  const event: AuditEvent = {
    seq,
    id,
    timestamp,
    actor: params.actor,
    actorRole: params.actorRole,
    category: params.category,
    action: params.action,
    entityId: params.entityId,
    summary: params.summary,
    metadata: safeMeta,
    prevHash,
    entryHash,
  };
  ledger.push(event);
  return event;
}

export function verifyAuditChain(ledger: AuditEvent[]): {
  valid: boolean;
  checkedCount: number;
  brokenAtSeq?: number;
  reason?: string;
} {
  let expectedPrev = 'GENESIS_00000000000000000000000000000000';
  for (const event of ledger) {
    if (event.prevHash !== expectedPrev) {
      return {
        valid: false,
        checkedCount: event.seq,
        brokenAtSeq: event.seq,
        reason: `Chain link mismatch at seq ${event.seq}: expected prevHash ${expectedPrev.slice(0, 12)}..., got ${event.prevHash.slice(0, 12)}...`,
      };
    }
    const recomputed = sha256Hex(
      canonicalStringify({
        seq: event.seq,
        id: event.id,
        timestamp: event.timestamp,
        actor: event.actor,
        actorRole: event.actorRole,
        category: event.category,
        action: event.action,
        entityId: event.entityId ?? null,
        summary: event.summary,
        metadata: event.metadata ?? null,
        prevHash: event.prevHash,
      })
    );
    if (recomputed !== event.entryHash) {
      return {
        valid: false,
        checkedCount: event.seq,
        brokenAtSeq: event.seq,
        reason: `Content tamper detected at seq ${event.seq}: stored hash does not match recomputed SHA-256 digest.`,
      };
    }
    expectedPrev = event.entryHash;
  }
  return { valid: true, checkedCount: ledger.length };
}
