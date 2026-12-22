import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Play } from 'lucide-react';
import { SectionCard, formatTimeShort } from './ui.tsx';
import type { Instrument, SystemStatePayload, Timeframe } from '../shared/types.ts';

interface BacktestLabViewProps {
  state: SystemStatePayload;
  busy: boolean;
  onRunBacktest: (params: {
    instrument: Instrument;
    timeframe: Timeframe;
    spreadPips: number;
    slippagePips: number;
    commissionPerLotUsd: number;
  }) => void;
}

export function BacktestLabView({ state, busy, onRunBacktest }: BacktestLabViewProps) {
  const [instrument, setInstrument] = useState<Instrument>(state.backtest.instrument);
  const [timeframe, setTimeframe] = useState<Timeframe>(state.backtest.timeframe);
  const [spreadPips, setSpreadPips] = useState(state.backtest.assumptions.spreadPips);
  const [slippagePips, setSlippagePips] = useState(state.backtest.assumptions.slippagePips);

  const bt = state.backtest;

  return (
    <div className="space-y-6">
      {/* Verdict Callout */}
      <div className="bg-amber-50 border border-amber-200 rounded-lg px-5 py-3.5 text-xs text-amber-900">
        <div className="font-semibold">Statistical Value-Add Verdict</div>
        <p className="mt-0.5">{bt.verdict}</p>
      </div>

      {/* Controls */}
      <SectionCard
        title="Walk-Forward Backtest &amp; Non-AI Baseline Runner"
        subtitle={`${bt.dateRange} · Includes realistic bid-ask spread, slippage, commission, and latency assumptions`}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Instrument</label>
            <select
              value={instrument}
              onChange={(e) => setInstrument(e.target.value as Instrument)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
            >
              {state.watchlist.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Timeframe</label>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as Timeframe)}
              className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md"
            >
              {(['5m', '15m', '1h', '4h'] as Timeframe[]).map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Spread Assumption (pips)</label>
            <input
              type="number"
              step="0.1"
              min="0.3"
              max="4.0"
              value={spreadPips}
              onChange={(e) => setSpreadPips(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Slippage (pips)</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="2.0"
              value={slippagePips}
              onChange={(e) => setSlippagePips(Number(e.target.value))}
              className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md"
            />
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onRunBacktest({
                instrument,
                timeframe,
                spreadPips,
                slippagePips,
                commissionPerLotUsd: 6.0,
              })
            }
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            {busy ? 'Running...' : 'Run Backtest'}
          </button>
        </div>
      </SectionCard>

      {/* Equity Curve Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8">
          <SectionCard
            title="Equity Curve: AI-Assisted vs Non-AI Baseline"
            subtitle="Chronological split: Train (days 1–30) · Validation (31–45) · Out-of-Sample (46–60)"
          >
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={bt.curve} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    minTickGap={24}
                  />
                  <YAxis
                    domain={['auto', 'auto']}
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    width={64}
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
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Line
                    type="monotone"
                    dataKey="aiEquity"
                    name="AI-Assisted Consensus"
                    stroke="#0f172a"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="baselineEquity"
                    name="Non-AI Baseline (HTF + ATR)"
                    stroke="#64748b"
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>
        </div>

        {/* Calibration Tracker */}
        <div className="xl:col-span-4">
          <SectionCard
            title="Model Confidence Calibration"
            subtitle="Raw reported confidence vs realized win rate (outside live path)"
          >
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bt.calibrationBuckets} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="bucketLabel"
                    tick={{ fontSize: 10, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                    width={36}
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
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey="reportedConfidenceMid"
                    name="Raw Confidence"
                    fill="#94a3b8"
                    radius={[3, 3, 0, 0]}
                  />
                  <Bar
                    dataKey="realizedWinRatePct"
                    name="Realized Win %"
                    fill="#0f172a"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Side-by-Side Comparison Metrics */}
      <SectionCard
        title="Performance Metrics &amp; Limitations"
        subtitle={`Latency ${bt.assumptions.latencyMs}ms · Rejected order rate ${bt.assumptions.rejectedOrderRatePct}% · Commission $${bt.assumptions.commissionPerLotUsd}/lot`}
      >
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Metric</th>
                <th className="py-2 px-3 text-right">AI-Assisted Consensus</th>
                <th className="py-2 pl-3 text-right">Non-AI Baseline (HTF + ATR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
              {[
                ['Trade Count (Sample Size)', bt.aiAssisted.tradeCount, bt.baselineNonAi.tradeCount],
                ['Win Rate (%)', `${bt.aiAssisted.winRatePct}%`, `${bt.baselineNonAi.winRatePct}%`],
                ['Expectancy (R)', `${bt.aiAssisted.expectancyR}R`, `${bt.baselineNonAi.expectancyR}R`],
                ['Profit Factor', bt.aiAssisted.profitFactor, bt.baselineNonAi.profitFactor],
                ['Net Return (%)', `${bt.aiAssisted.netReturnPct}%`, `${bt.baselineNonAi.netReturnPct}%`],
                ['Max Drawdown (%)', `${bt.aiAssisted.maxDrawdownPct}%`, `${bt.baselineNonAi.maxDrawdownPct}%`],
                ['Total Costs Drag ($)', `$${bt.aiAssisted.totalCostsUsd}`, `$${bt.baselineNonAi.totalCostsUsd}`],
                ['95% Confidence Interval', bt.aiAssisted.confidenceInterval95, bt.baselineNonAi.confidenceInterval95],
              ].map(([label, a, b]) => (
                <tr key={String(label)}>
                  <td className="py-2 pr-3 font-sans font-medium text-slate-800">{label}</td>
                  <td className="py-2 px-3 text-right text-slate-900">{a}</td>
                  <td className="py-2 pl-3 text-right text-slate-600">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 pt-3 border-t border-slate-100 list-disc pl-5 text-xs text-slate-600 space-y-1">
          {bt.limitations.map((lim, i) => (
            <li key={i}>{lim}</li>
          ))}
        </ul>
      </SectionCard>

      {/* Experiment Registry */}
      <SectionCard
        title="Experiment Registry"
        subtitle="Reproducible record of strategy versions, parameters, model versions, datasets, and costs"
      >
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Experiment</th>
                <th className="py-2 px-3">Kind</th>
                <th className="py-2 px-3">Dataset / Range</th>
                <th className="py-2 px-3">Metrics Summary</th>
                <th className="py-2 pl-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {state.experiments.map((exp) => (
                <tr key={exp.id}>
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-900">{exp.name}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {exp.id} · {exp.strategyVersion}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700">{exp.kind}</td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                    <div>{exp.datasetId}</div>
                    <div>{exp.dataRange}</div>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700">{exp.metricsSummary}</td>
                  <td className="py-2.5 pl-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {formatTimeShort(exp.createdAt)}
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
