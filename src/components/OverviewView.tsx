import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { RefreshCw, Play, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import { SectionCard, StatusText, formatTimeShort, formatUsd } from './ui.tsx';
import type { Instrument, SystemStatePayload, Timeframe } from '../shared/types.ts';

interface OverviewViewProps {
  state: SystemStatePayload;
  busy: boolean;
  onRefreshMarket: (tf: Timeframe) => void;
  onAnalyze: (params: {
    instrument: Instrument;
    timeframe: Timeframe;
    useLiveGemini: boolean;
    forceDisagreement?: boolean;
    forceCriticalCritique?: boolean;
  }) => void;
  onOpenProposal: (id: string) => void;
  onNavigate: (tab: string) => void;
}

export function OverviewView({
  state,
  busy,
  onRefreshMarket,
  onAnalyze,
  onOpenProposal,
  onNavigate,
}: OverviewViewProps) {
  const [selectedPair, setSelectedPair] = useState<Instrument>('EURUSD');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [useLiveGemini, setUseLiveGemini] = useState(false);

  const selectedSnap = useMemo(
    () => state.snapshots.find((s) => s.instrument === selectedPair) ?? state.snapshots[0],
    [state.snapshots, selectedPair]
  );

  const chartData = useMemo(() => {
    if (!selectedSnap) return [];
    const slice = selectedSnap.candles.slice(-48);
    return slice.map((c, idx) => {
      const start = Math.max(0, idx - 9);
      const avg = slice.slice(start, idx + 1).reduce((s, x) => s + x.close, 0) / (idx - start + 1);
      return {
        time: c.timestamp.slice(11, 16),
        close: c.close,
        ema: Number(avg.toFixed(selectedSnap.pipSize === 0.01 ? 3 : 5)),
      };
    });
  }, [selectedSnap]);

  const budgetUsedUsd =
    state.account.dynamicDailyRiskBudgetInitialUsd - state.account.dynamicDailyRiskBudgetRemainingUsd;
  const budgetPct = Math.min(
    100,
    Math.round((budgetUsedUsd / Math.max(1, state.account.dynamicDailyRiskBudgetInitialUsd)) * 100)
  );
  const eligibleCount = state.proposals.filter((p) => p.lifecycleState === 'ELIGIBLE_PROPOSAL').length;

  return (
    <div className="space-y-6">
      {/* Primary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="p-4">
          <div className="text-xs text-slate-500">Demo Equity</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatUsd(state.account.equityUsd)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Bal {formatUsd(state.account.balanceUsd)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Session P&amp;L (Demo)</div>
          <div
            className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
              state.account.realizedPnlTodayUsd + state.account.unrealizedPnlUsd >= 0
                ? 'text-emerald-700'
                : 'text-red-700'
            }`}
          >
            {formatUsd(state.account.realizedPnlTodayUsd + state.account.unrealizedPnlUsd, true)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            Realized {formatUsd(state.account.realizedPnlTodayUsd, true)} · Float{' '}
            {formatUsd(state.account.unrealizedPnlUsd, true)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Dynamic Daily Risk Budget</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {formatUsd(state.account.dynamicDailyRiskBudgetRemainingUsd)}
          </div>
          <div className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
            {budgetPct}% allocated of {formatUsd(state.account.dynamicDailyRiskBudgetInitialUsd)}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Pending Human Approvals</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {eligibleCount}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            <button
              type="button"
              onClick={() => onNavigate('proposals')}
              className="text-slate-800 underline underline-offset-2 hover:text-slate-950"
            >
              Review proposal queue
            </button>
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-500">Composite Health Score</div>
          <div className="text-xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {state.health.compositeScore}/100
          </div>
          <div className="mt-1">
            <StatusText tone={state.health.blocksNewOrders ? 'veto' : 'pass'}>
              {state.health.blocksNewOrders ? 'Orders Blocked' : 'Nominal — Demo Ready'}
            </StatusText>
          </div>
        </div>
      </div>

      {/* Main Split: Chart + Research Runner */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8">
          <SectionCard
            title={`${selectedPair} · Frozen ${selectedSnap?.timeframe ?? timeframe} Snapshot`}
            subtitle={
              selectedSnap
                ? `${selectedSnap.provider} · Captured ${formatTimeShort(selectedSnap.capturedAt)} · Spread ${selectedSnap.spreadPips.toFixed(2)} pips`
                : 'No snapshot loaded'
            }
            action={
              <div className="flex items-center gap-2">
                <div className="flex items-center bg-slate-100 rounded-md p-0.5">
                  {(['5m', '15m', '1h', '4h'] as Timeframe[]).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        setTimeframe(tf);
                        onRefreshMarket(tf);
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap transition-colors ${
                        timeframe === tf
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRefreshMarket(timeframe)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                  Refresh Snapshot
                </button>
              </div>
            }
          >
            {selectedSnap ? (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-4 mb-4">
                  <div className="flex items-baseline gap-4 font-mono tabular-nums">
                    <div>
                      <span className="text-xs text-slate-500 mr-1.5 font-sans">Bid</span>
                      <span className="text-lg font-semibold text-slate-900">
                        {selectedSnap.bid.toFixed(selectedSnap.pipSize === 0.01 ? 3 : 5)}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs text-slate-500 mr-1.5 font-sans">Ask</span>
                      <span className="text-lg font-semibold text-slate-900">
                        {selectedSnap.ask.toFixed(selectedSnap.pipSize === 0.01 ? 3 : 5)}
                      </span>
                    </div>
                    <span className="text-xs text-slate-500">
                      HTF 1h {selectedSnap.higherTimeframeSummary.tf1hBias} · 4h{' '}
                      {selectedSnap.higherTimeframeSummary.tf4hBias}
                    </span>
                  </div>
                  <StatusText tone={selectedSnap.dataQuality.isValid ? 'pass' : 'veto'}>
                    {selectedSnap.dataQuality.isValid
                      ? `Data Valid · Age ${selectedSnap.dataQuality.quoteAgeSeconds}s`
                      : `Quality Fail · ${selectedSnap.dataQuality.issues.length} issue(s)`}
                  </StatusText>
                </div>

                <div className="h-[260px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                      <defs>
                        <linearGradient id="fxPriceGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#1e3a8a" stopOpacity={0.14} />
                          <stop offset="95%" stopColor="#1e3a8a" stopOpacity={0.01} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis
                        dataKey="time"
                        tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                        axisLine={{ stroke: '#e2e8f0' }}
                        tickLine={false}
                        minTickGap={28}
                      />
                      <YAxis
                        domain={['auto', 'auto']}
                        tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                        axisLine={false}
                        tickLine={false}
                        width={62}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: '#0f172a',
                          border: 'none',
                          borderRadius: '6px',
                          fontSize: '12px',
                          color: '#f8fafc',
                          fontFamily: 'IBM Plex Mono',
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="close"
                        name="Close"
                        stroke="#0f172a"
                        strokeWidth={1.75}
                        fill="url(#fxPriceGrad)"
                        isAnimationActive={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="ema"
                        name="SMA(10)"
                        stroke="#2563eb"
                        strokeWidth={1.25}
                        strokeDasharray="4 3"
                        fill="none"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <p className="text-[11px] text-slate-500 mt-3">{selectedSnap.provenanceNote}</p>
              </>
            ) : (
              <div className="py-12 text-center text-sm text-slate-500">No snapshot available.</div>
            )}
          </SectionCard>
        </div>

        {/* Research Pipeline Runner */}
        <div className="xl:col-span-4">
          <SectionCard
            title="Run Research Pipeline"
            subtitle="Generates a hashed proposal candidate. Never places an order automatically."
          >
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Instrument</label>
                <select
                  value={selectedPair}
                  onChange={(e) => setSelectedPair(e.target.value as Instrument)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  {state.watchlist.map((inst) => (
                    <option key={inst} value={inst}>
                      {inst}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={useLiveGemini}
                    onChange={(e) => setUseLiveGemini(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-slate-900 focus:ring-slate-900"
                  />
                  <div>
                    <div className="text-xs font-medium text-slate-900">
                      Include live Gemini Interactions API opinion &amp; critic
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {state.geminiConfigured
                        ? 'Server-side Gemini key detected. Combines live Gemini analyst + adversarial critic with mock peer adapters.'
                        : 'No GEMINI_API_KEY detected in server environment; leave unchecked for local offline mock adapters.'}
                    </div>
                  </div>
                </label>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onAnalyze({
                    instrument: selectedPair,
                    timeframe,
                    useLiveGemini,
                  })
                }
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4" />
                {busy ? 'Running Pipeline...' : `Analyze ${selectedPair} Snapshot`}
              </button>

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="text-xs font-medium text-slate-700">Failure-Mode Stress Triggers</div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onAnalyze({
                        instrument: selectedPair,
                        timeframe,
                        useLiveGemini: false,
                        forceDisagreement: true,
                      })
                    }
                    className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-50 text-left"
                  >
                    Test Disagreement
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onAnalyze({
                        instrument: selectedPair,
                        timeframe,
                        useLiveGemini: false,
                        forceCriticalCritique: true,
                      })
                    }
                    className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-50 text-left"
                  >
                    Test Critic Veto
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Verifies conservative consensus downgrades to NO_TRADE rather than relaxing thresholds.
                </p>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Watchlist & Latest Ranked Proposals */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-6">
          <SectionCard
            title="Watchlist · Major Pairs"
            subtitle="Click any pair to inspect its frozen candle snapshot"
          >
            <div className="overflow-x-auto -mx-5 px-5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-3">Pair</th>
                    <th className="py-2 px-3 text-right">Bid</th>
                    <th className="py-2 px-3 text-right">Ask</th>
                    <th className="py-2 px-3 text-right">Spread</th>
                    <th className="py-2 pl-3">HTF Bias</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {state.snapshots.map((s) => {
                    const digits = s.pipSize === 0.01 ? 3 : 5;
                    const active = s.instrument === selectedPair;
                    return (
                      <tr
                        key={s.instrument}
                        onClick={() => setSelectedPair(s.instrument)}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-slate-50' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{s.instrument}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {s.bid.toFixed(digits)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {s.ask.toFixed(digits)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                          {s.spreadPips.toFixed(2)}p
                        </td>
                        <td className="py-2.5 pl-3">
                          <span className="inline-flex items-center gap-1 text-slate-700">
                            {s.higherTimeframeSummary.tf1hBias === 'BULLISH' ? (
                              <ArrowUpRight className="w-3.5 h-3.5 text-emerald-700" />
                            ) : s.higherTimeframeSummary.tf1hBias === 'BEARISH' ? (
                              <ArrowDownRight className="w-3.5 h-3.5 text-red-700" />
                            ) : null}
                            {s.higherTimeframeSummary.alignment}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>

        <div className="xl:col-span-6">
          <SectionCard
            title="Ranked Proposals"
            subtitle="Display order uses transparent weighted score; never bypasses risk vetoes"
            action={
              <button
                type="button"
                onClick={() => onNavigate('proposals')}
                className="text-xs font-medium text-slate-700 hover:text-slate-950 underline underline-offset-2"
              >
                Open full queue
              </button>
            }
          >
            <div className="overflow-x-auto -mx-5 px-5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                    <th className="py-2 pr-3">Proposal</th>
                    <th className="py-2 px-2">Direction</th>
                    <th className="py-2 px-2 text-right">Rank</th>
                    <th className="py-2 px-2">Critic</th>
                    <th className="py-2 pl-2">State</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {state.proposals.slice(0, 6).map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => onOpenProposal(p.id)}
                      className="cursor-pointer hover:bg-slate-50 transition-colors"
                    >
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-slate-900">{p.instrument}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{p.id}</div>
                      </td>
                      <td className="py-2.5 px-2 font-mono font-medium text-slate-800">{p.direction}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700">
                        {p.ranking.compositeScore.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2">
                        <StatusText
                          tone={
                            p.critique.severity === 'CRITICAL'
                              ? 'veto'
                              : p.critique.severity === 'HIGH'
                                ? 'warn'
                                : 'neutral'
                          }
                        >
                          {p.critique.severity}
                        </StatusText>
                      </td>
                      <td className="py-2.5 pl-2">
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Economic Calendar & Untrusted Text Isolation */}
      <SectionCard
        title="Economic Calendar Gate"
        subtitle={`Fail-closed rule: no new proposals within ${state.config.preEventBlackoutMinutes}m pre-event or ${state.config.postEventCooldownMinutes}m post-event for HIGH impact releases. Raw text is quarantined against prompt injection.`}
      >
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Currency</th>
                <th className="py-2 px-3">Event</th>
                <th className="py-2 px-3">Impact</th>
                <th className="py-2 px-3">Scheduled (UTC)</th>
                <th className="py-2 px-3">Verified Fact</th>
                <th className="py-2 pl-3">Window</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {state.calendarEvents.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">{ev.currency}</td>
                  <td className="py-2.5 px-3">
                    <div className="text-slate-900 font-medium">{ev.title}</div>
                    <div className="text-[11px] text-slate-500">{ev.source}</div>
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusText tone={ev.impact === 'HIGH' ? 'veto' : 'neutral'}>{ev.impact}</StatusText>
                  </td>
                  <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                    {formatTimeShort(ev.scheduledAt)}
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">{ev.verifiedFact}</td>
                  <td className="py-2.5 pl-3">
                    <StatusText
                      tone={
                        ev.status === 'ACTIVE_BLACKOUT'
                          ? 'veto'
                          : ev.status === 'POST_COOLDOWN'
                            ? 'warn'
                            : 'pass'
                      }
                    >
                      {ev.status.replace(/_/g, ' ')}
                    </StatusText>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}
