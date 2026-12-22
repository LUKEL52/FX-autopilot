import { useState } from 'react';
import { Check, X, ShieldAlert, Lock } from 'lucide-react';
import { SectionCard, StatusText, formatTimeShort, formatUsd } from './ui.tsx';
import type { Proposal, SystemStatePayload } from '../shared/types.ts';

interface ProposalsViewProps {
  state: SystemStatePayload;
  selectedId: string | null;
  busy: boolean;
  onSelect: (id: string) => void;
  onApprove: (proposal: Proposal, options?: { simulatePartialFill?: boolean; simulateTimeout?: boolean }) => void;
  onReject: (id: string, reason: string) => void;
}

export function ProposalsView({
  state,
  selectedId,
  busy,
  onSelect,
  onApprove,
  onReject,
}: ProposalsViewProps) {
  const [filter, setFilter] = useState<'ALL' | 'ELIGIBLE' | 'BLOCKED'>('ALL');
  const [simPartial, setSimPartial] = useState(false);
  const [simTimeout, setSimTimeout] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const filtered = state.proposals.filter((p) => {
    if (filter === 'ELIGIBLE') return p.lifecycleState === 'ELIGIBLE_PROPOSAL';
    if (filter === 'BLOCKED') return p.lifecycleState === 'VETOED' || p.lifecycleState === 'NO_TRADE';
    return true;
  });

  const active =
    filtered.find((p) => p.id === selectedId) ??
    state.proposals.find((p) => p.id === selectedId) ??
    filtered[0] ??
    null;

  const isApprover = state.activeRole === 'APPROVER';
  const canExecuteDemo =
    active &&
    active.lifecycleState === 'ELIGIBLE_PROPOSAL' &&
    isApprover &&
    state.operatingMode === 'VERIFIED_DEMO_TRADING' &&
    !state.killSwitch.active &&
    !state.health.blocksNewOrders;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
      {/* Left Queue */}
      <div className="xl:col-span-4 space-y-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
          {(['ALL', 'ELIGIBLE', 'BLOCKED'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`flex-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                filter === tab ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab === 'ALL' ? 'All' : tab === 'ELIGIBLE' ? 'Eligible' : 'No Trade / Veto'}
            </button>
          ))}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-[760px] overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No proposals match this filter.
            </div>
          ) : (
            filtered.map((p) => {
              const selected = active?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onSelect(p.id);
                    setConfirmOpen(false);
                  }}
                  className={`w-full text-left p-4 transition-colors ${
                    selected ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {p.instrument} · <span className="font-mono">{p.direction}</span>
                    </span>
                    <span className="text-xs font-mono tabular-nums text-slate-600">
                      Rank {p.ranking.compositeScore.toFixed(1)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 mt-1 font-mono">
                    <span>{p.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{p.features.regime}</span>
                    <span aria-hidden="true">·</span>
                    <span>Critic {p.critique.severity}</span>
                  </div>
                  <div className="mt-2">
                    <StatusText
                      tone={
                        p.lifecycleState === 'ELIGIBLE_PROPOSAL' ||
                        p.lifecycleState === 'BROKER_CONFIRMED_POSITION'
                          ? 'pass'
                          : p.lifecycleState === 'VETOED'
                            ? 'veto'
                            : 'warn'
                      }
                    >
                      {p.lifecycleState.replace(/_/g, ' ')}
                    </StatusText>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Full Audit & Approval Detail */}
      <div className="xl:col-span-8 space-y-5">
        {!active ? (
          <SectionCard title="Proposal Detail">
            <div className="py-12 text-center text-sm text-slate-500">
              Select a proposal from the left queue to inspect its features, model votes, adversarial critique, and deterministic risk evaluation.
            </div>
          </SectionCard>
        ) : (
          <>
            {/* Header & Immutable Hash */}
            <SectionCard
              title={`${active.instrument} · ${active.direction} (${active.timeframe})`}
              subtitle={`Lifecycle: ${active.lifecycleState.replace(/_/g, ' ')} · Created ${formatTimeShort(active.createdAt)} · Expires ${formatTimeShort(active.expiresAt)}`}
              action={
                <div className="text-right font-mono text-[11px] text-slate-500">
                  <div>{active.hashAlgorithm} Immutable Hash</div>
                  <div className="text-slate-900 font-medium">{active.proposalHash.slice(0, 20)}...</div>
                </div>
              }
            >
              {/* Trade Parameters Row */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-100 text-xs">
                <div>
                  <div className="text-slate-500">Entry Condition</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {active.direction === 'NO_TRADE' ? 'None' : active.entryPrice}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Stop-Loss / Target</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {active.direction === 'NO_TRADE'
                      ? 'N/A'
                      : `${active.stopLossPrice} / ${active.takeProfitPrice}`}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Size / Risk Cash</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {active.riskEvaluation.positionSizeLots.toFixed(2)} lots ·{' '}
                    {formatUsd(active.riskEvaluation.cashRiskUsd)} ({active.riskEvaluation.riskPctOfEquity}%)
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">R:R / Spread</div>
                  <div className="font-mono tabular-nums font-medium text-slate-900 mt-0.5">
                    {active.riskEvaluation.riskRewardRatio.toFixed(2)}R · {active.spreadAtCreationPips}p
                  </div>
                </div>
              </div>

              {/* Approval Action Bar */}
              <div className="pt-4">
                {active.lifecycleState === 'ELIGIBLE_PROPOSAL' ? (
                  <div className="space-y-3">
                    {!isApprover ? (
                      <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5">
                        <Lock className="w-4 h-4 shrink-0" />
                        Role separation active: Researcher role cannot approve orders. Switch to Approver role in header to authorize demo execution.
                      </div>
                    ) : state.operatingMode !== 'VERIFIED_DEMO_TRADING' ? (
                      <div className="flex items-center gap-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-3.5 py-2.5">
                        <ShieldAlert className="w-4 h-4 shrink-0" />
                        Operating mode is {state.operatingMode}. Demo order submission is disabled.
                      </div>
                    ) : null}

                    {confirmOpen ? (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                        <div className="text-xs font-semibold text-slate-900">
                          Confirm single-use human approval (DEMO ONLY)
                        </div>
                        <p className="text-xs text-slate-600">
                          This authorizes exactly one demo-simulator order bound to SHA-256 hash{' '}
                          <span className="font-mono text-slate-900">{active.proposalHash.slice(0, 16)}...</span>.
                          All risk limits, quote freshness, calendar blackout, and environment checks will be re-run immediately before submission.
                        </p>
                        <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={simPartial}
                              onChange={(e) => setSimPartial(e.target.checked)}
                            />
                            Simulate partial fill (60%)
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={simTimeout}
                              onChange={(e) => setSimTimeout(e.target.checked)}
                            />
                            Simulate timeout &amp; reconcile
                          </label>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy || !canExecuteDemo}
                            onClick={() => {
                              setConfirmOpen(false);
                              onApprove(active, {
                                simulatePartialFill: simPartial,
                                simulateTimeout: simTimeout,
                              });
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-md hover:bg-emerald-800 disabled:opacity-50"
                          >
                            <Check className="w-3.5 h-3.5" />
                            Confirm &amp; Place Demo Order
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmOpen(false)}
                            className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          disabled={busy || !canExecuteDemo}
                          onClick={() => setConfirmOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve Demo Order
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onReject(active.id, 'Rejected by human reviewer after critique inspection.')}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          Reject Proposal
                        </button>
                      </div>
                    )}
                  </div>
                ) : active.approval ? (
                  <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3.5 py-2.5 font-mono">
                    Approved by {active.approval.approverId} · Single-use token {active.approval.singleUseToken} (consumed) · Order {active.demoOrderId}
                  </div>
                ) : (
                  <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3.5 py-2.5">
                    {active.consensus.reasons.join(' ')}
                  </div>
                )}
              </div>
            </SectionCard>

            {/* Adversarial Critic (Prominently Displayed!) */}
            <SectionCard
              title={`Adversarial Critic Report · Severity: ${active.critique.severity}`}
              subtitle={`${active.critique.criticProvider} (${active.critique.criticModelVersion}) · Resolution: ${active.critique.resolutionStatus.replace(/_/g, ' ')}`}
            >
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Strongest Failure Case</div>
                  <p className="text-slate-700 mt-1">{active.critique.strongestFailureCase}</p>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">Contradictory Evidence</div>
                    <ul className="list-disc pl-4 space-y-1 text-slate-600">
                      {active.critique.contradictoryEvidence.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-slate-800 mb-1">Reasons to Choose NO_TRADE</div>
                    <ul className="list-disc pl-4 space-y-1 text-slate-600">
                      {active.critique.reasonsForNoTrade.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">
                  <strong>Resolution log:</strong> {active.critique.resolutionNote}
                </div>
              </div>
            </SectionCard>

            {/* Multi-Model Opinions */}
            <SectionCard
              title="Multi-Model Consensus &amp; Opinions"
              subtitle={`${active.consensus.policyName} · Route: ${active.consensus.regimeRoutingApplied} · Votes: ${active.consensus.buyVotes} BUY / ${active.consensus.sellVotes} SELL / ${active.consensus.noTradeVotes} NO_TRADE · All confidence scores are raw uncalibrated opinions`}
            >
              <div className="divide-y divide-slate-100">
                {active.modelOpinions.map((op) => (
                  <div key={op.id} className="py-3.5 first:pt-0 last:pb-0 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-slate-900">{op.provider}</span>
                        <span className="text-slate-500 ml-2 font-mono">{op.modelVersion}</span>
                        <span className="text-slate-400 ml-2">
                          ({op.isMockProvider ? 'Offline Mock' : 'Live Gemini'})
                        </span>
                      </div>
                      <div className="font-mono tabular-nums flex items-center gap-3">
                        <StatusText
                          tone={
                            op.direction === 'BUY'
                              ? 'pass'
                              : op.direction === 'SELL'
                                ? 'veto'
                                : 'neutral'
                          }
                        >
                          {op.direction}
                        </StatusText>
                        <span className="text-slate-700">
                          {op.confidenceScore}/100 (uncalibrated)
                        </span>
                        <span className="text-slate-500">{op.latencyMs}ms</span>
                      </div>
                    </div>
                    <p className="text-slate-700">{op.thesis}</p>
                    <div className="text-[11px] text-slate-500">
                      Invalidation: {op.invalidationConditions.join(' ')}
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>

            {/* Deterministic Risk Checks */}
            <SectionCard
              title="Independent Deterministic Risk Engine Checks"
              subtitle={`Engine Status: ${active.riskEvaluation.engineStatus} · Cannot be bypassed by AI models, UI, or fallback paths`}
            >
              <div className="overflow-x-auto -mx-5 px-5">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2 pr-3">Control</th>
                      <th className="py-2 px-3">Actual</th>
                      <th className="py-2 px-3">Limit</th>
                      <th className="py-2 px-3">Result</th>
                      <th className="py-2 pl-3">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {active.riskEvaluation.checks.map((chk) => (
                      <tr key={chk.code}>
                        <td className="py-2 pr-3 font-medium text-slate-900 whitespace-nowrap">
                          {chk.label}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {chk.actualValue}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {chk.limitValue}
                        </td>
                        <td className="py-2 px-3">
                          <StatusText
                            tone={chk.status === 'PASS' ? 'pass' : chk.status === 'WARN' ? 'warn' : 'veto'}
                          >
                            {chk.status}
                          </StatusText>
                        </td>
                        <td className="py-2 pl-3 text-slate-600">{chk.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>

            {/* Quantitative Feature Attribution */}
            <SectionCard
              title="Quantitative Feature Attribution"
              subtitle={`Reproducible feature hash: ${active.features.reproducibleHash.slice(0, 20)}... · Filter Score: ${active.features.quantFilterStrength}/100`}
            >
              <div className="overflow-x-auto -mx-5 px-5">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                      <th className="py-2 pr-3">Feature</th>
                      <th className="py-2 px-3 font-mono">Value</th>
                      <th className="py-2 px-3">Lookback / Warm-up</th>
                      <th className="py-2 px-3">Contribution</th>
                      <th className="py-2 pl-3">Limitation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {active.features.indicators.map((ind) => (
                      <tr key={ind.name}>
                        <td className="py-2 pr-3 font-medium text-slate-900 whitespace-nowrap">
                          {ind.name}
                        </td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {ind.value}
                        </td>
                        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                          {ind.lookback} ({ind.warmupBars} bars)
                        </td>
                        <td className="py-2 px-3">
                          <StatusText
                            tone={
                              ind.signalContribution === 'BULLISH' || ind.signalContribution === 'FILTER_PASS'
                                ? 'pass'
                                : ind.signalContribution === 'BEARISH' || ind.signalContribution === 'FILTER_BLOCK'
                                  ? 'veto'
                                  : 'neutral'
                            }
                          >
                            {ind.signalContribution.replace(/_/g, ' ')}
                          </StatusText>
                        </td>
                        <td className="py-2 pl-3 text-slate-600">{ind.limitation}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </SectionCard>
          </>
        )}
      </div>
    </div>
  );
}
