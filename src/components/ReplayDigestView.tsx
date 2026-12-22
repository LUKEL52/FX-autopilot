import { useState } from 'react';
import { FlaskConical } from 'lucide-react';
import { SectionCard, StatusText, formatUsd } from './ui.tsx';
import type { Proposal, SystemStatePayload } from '../shared/types.ts';

interface ReplayDigestViewProps {
  state: SystemStatePayload;
  busy: boolean;
  onRunReplay: (params: {
    snapshotId: string;
    minConfidence: number;
    maxSpreadPips: number;
  }) => Promise<Proposal | null>;
}

export function ReplayDigestView({ state, busy, onRunReplay }: ReplayDigestViewProps) {
  const [snapshotId, setSnapshotId] = useState(state.snapshots[0]?.snapshotId ?? '');
  const [minConfidence, setMinConfidence] = useState(70);
  const [maxSpreadPips, setMaxSpreadPips] = useState(2.0);
  const [replayResult, setReplayResult] = useState<Proposal | null>(null);

  const d = state.dailyDigest;

  return (
    <div className="space-y-6">
      {/* Isolated Replay & What-If */}
      <SectionCard
        title="Replay &amp; What-If Lab (Isolated — No Demo Broker Route)"
        subtitle="Re-runs the full quantitative, consensus, adversarial critic, and risk pipeline against a frozen snapshot without affecting live demo approvals."
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Frozen Snapshot</label>
            <select
              value={snapshotId}
              onChange={(e) => setSnapshotId(e.target.value)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md font-mono"
            >
              {state.snapshots.map((s) => (
                <option key={s.snapshotId} value={s.snapshotId}>
                  {s.instrument} · {s.timeframe} ({s.snapshotId.slice(-6)})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">What-If Min Confidence</label>
            <input
              type="number"
              min="50"
              max="95"
              value={minConfidence}
              onChange={(e) => setMinConfidence(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">What-If Max Spread (pips)</label>
            <input
              type="number"
              step="0.1"
              min="0.5"
              max="4.0"
              value={maxSpreadPips}
              onChange={(e) => setMaxSpreadPips(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
            />
          </div>
          <button
            type="button"
            disabled={busy || !snapshotId}
            onClick={async () => {
              const res = await onRunReplay({ snapshotId, minConfidence, maxSpreadPips });
              if (res) setReplayResult(res);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {busy ? 'Running...' : 'Run Isolated Replay'}
          </button>
        </div>

        {replayResult ? (
          <div className="mt-4 pt-4 border-t border-slate-200 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900">
                REPLAY OUTPUT (NON-EXECUTABLE) · {replayResult.instrument} {replayResult.direction}
              </div>
              <StatusText tone="warn">ISOLATED REPLAY — NO ORDER ROUTE</StatusText>
            </div>
            <p className="text-slate-600">
              State: <strong>{replayResult.lifecycleState}</strong> · Regime:{' '}
              {replayResult.features.regime} · Quant Score:{' '}
              {replayResult.features.quantFilterStrength}/100 · Critic:{' '}
              {replayResult.critique.severity} ({replayResult.critique.resolutionStatus})
            </p>
            <p className="text-slate-600">
              Consensus reasoning: {replayResult.consensus.reasons.join(' ')}
            </p>
          </div>
        ) : null}
      </SectionCard>

      {/* Daily Research Digest */}
      <SectionCard
        title={`Daily Research Digest · ${d.date}`}
        subtitle="End-of-session summary including veto reasons, model disagreements, baseline comparison, costs, and caveats"
      >
        <p className="text-sm text-slate-800 pb-4 border-b border-slate-100">{d.sessionSummary}</p>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4 py-4 border-b border-slate-100 text-xs">
          <div>
            <div className="text-slate-500">Evaluated</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
              {d.totalProposals}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Eligible</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-emerald-700 mt-0.5">
              {d.eligibleCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500">NO_TRADE</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-amber-700 mt-0.5">
              {d.noTradeCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Vetoed</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-red-700 mt-0.5">
              {d.vetoedCount}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Disagreements</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
              {d.modelDisagreements}
            </div>
          </div>
          <div>
            <div className="text-slate-500">AI Spend</div>
            <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
              {formatUsd(d.totalAiCostUsd)}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 text-xs">
          <div>
            <div className="font-semibold text-slate-900 mb-2">Top Deterministic Veto Reasons</div>
            {d.topVetoReasons.length === 0 ? (
              <p className="text-slate-500">No risk vetoes triggered in current queue.</p>
            ) : (
              <ul className="space-y-1.5 font-mono">
                {d.topVetoReasons.map((v) => (
                  <li key={v.reason} className="flex justify-between text-slate-700">
                    <span>{v.reason}</span>
                    <span className="tabular-nums font-semibold">{v.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <div className="font-semibold text-slate-900 mb-2">Baseline Comparison &amp; Caveats</div>
            <p className="text-slate-700 mb-2">{d.baselineComparisonNote}</p>
            <ul className="list-disc pl-4 space-y-1 text-slate-500">
              {d.caveats.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
