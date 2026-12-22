import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  ReferenceLine,
} from 'recharts';
import { SectionCard, StatusText, formatTimeShort, formatUsd } from './ui.tsx';
import type { RiskConfig, SystemStatePayload } from '../shared/types.ts';

interface PositionsRiskViewProps {
  state: SystemStatePayload;
  busy: boolean;
  onClosePosition: (id: string) => void;
  onUpdateRiskConfig: (patch: Partial<RiskConfig>) => void;
}

export function PositionsRiskView({
  state,
  busy,
  onClosePosition,
  onUpdateRiskConfig,
}: PositionsRiskViewProps) {
  const [defaultRisk, setDefaultRisk] = useState(state.config.defaultRiskPerTradePct);
  const [minConf, setMinConf] = useState(state.config.minReportedConfidenceThreshold);
  const [blackoutMin, setBlackoutMin] = useState(state.config.preEventBlackoutMinutes);
  const [dynamicTightening, setDynamicTightening] = useState(
    state.config.dynamicDailyRiskTighteningEnabled
  );

  const openPositions = state.positions.filter((p) => p.status === 'OPEN');
  const closedPositions = state.positions.filter((p) => p.status === 'CLOSED');
  const isApprover = state.activeRole === 'APPROVER';

  return (
    <div className="space-y-6">
      {/* Open Demo Positions */}
      <SectionCard
        title={`Open Demo Positions (${openPositions.length}/${state.config.maxConcurrentPositions})`}
        subtitle="No overnight holds enabled; session-close cutoff enforced at 21:00 UTC"
      >
        {openPositions.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No open demo positions. Approve an eligible proposal in the Proposals queue to simulate entry.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-3">Position</th>
                  <th className="py-2 px-3">Side</th>
                  <th className="py-2 px-3 text-right">Lots</th>
                  <th className="py-2 px-3 text-right">Entry</th>
                  <th className="py-2 px-3 text-right">Mark</th>
                  <th className="py-2 px-3 text-right">SL / TP</th>
                  <th className="py-2 px-3 text-right">Risk</th>
                  <th className="py-2 px-3 text-right">Unrealized</th>
                  <th className="py-2 pl-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {openPositions.map((pos) => (
                  <tr key={pos.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-slate-900">{pos.instrument}</div>
                      <div className="font-mono text-[11px] text-slate-500">{pos.id}</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-medium">
                      <StatusText tone={pos.direction === 'BUY' ? 'pass' : 'veto'}>
                        {pos.direction}
                      </StatusText>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pos.lots.toFixed(2)}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pos.entryPrice}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{pos.currentPrice}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                      {pos.stopLossPrice} / {pos.takeProfitPrice}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {formatUsd(pos.riskUsd)} ({pos.riskPct.toFixed(2)}%)
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums font-medium ${
                        pos.unrealizedPnlUsd >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {formatUsd(pos.unrealizedPnlUsd, true)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onClosePosition(pos.id)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-50"
                      >
                        Close Demo
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Currency Exposure & Correlation */}
        <div className="xl:col-span-6">
          <SectionCard
            title="Net Currency Exposure (% of Demo Equity)"
            subtitle={`Monitors overlapping USD & major currency concentration. Limit: ${state.config.maxCurrencyConcentrationPct}% notional.`}
          >
            {state.currencyExposure.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                Zero active currency exposure.
              </div>
            ) : (
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={state.currencyExposure} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="currency"
                      tick={{ fontSize: 12, fill: '#0f172a', fontFamily: 'IBM Plex Mono' }}
                      axisLine={{ stroke: '#e2e8f0' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'IBM Plex Mono' }}
                      axisLine={false}
                      tickLine={false}
                      width={44}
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
                    <ReferenceLine
                      y={state.config.maxCurrencyConcentrationPct}
                      stroke="#b91c1c"
                      strokeDasharray="4 4"
                    />
                    <Bar dataKey="pctOfEquity" name="% of Equity" fill="#0f172a" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </SectionCard>
        </div>

        {/* Deterministic Risk Configuration */}
        <div className="xl:col-span-6">
          <SectionCard
            title="Deterministic Risk Limits"
            subtitle={`Config version ${state.config.version} · Hard cap ${state.config.hardMaxRiskPerTradePct.toFixed(1)}% is immutable`}
          >
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Default Risk / Trade (%)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="1.5"
                    value={defaultRisk}
                    onChange={(e) => setDefaultRisk(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <div className="text-[11px] text-slate-500 mt-1">Hard cap: 1.0%</div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Min Confidence Gate
                  </label>
                  <input
                    type="number"
                    min="60"
                    max="95"
                    value={minConf}
                    onChange={(e) => setMinConf(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <div className="text-[11px] text-slate-500 mt-1">Default: 70/100</div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Event Blackout (min)
                  </label>
                  <input
                    type="number"
                    min="15"
                    max="180"
                    value={blackoutMin}
                    onChange={(e) => setBlackoutMin(Number(e.target.value))}
                    className="w-full px-3 py-2 font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
                  />
                  <div className="text-[11px] text-slate-500 mt-1">Pre-event window</div>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={dynamicTightening}
                  onChange={(e) => setDynamicTightening(e.target.checked)}
                />
                <span className="text-slate-700">
                  Enable dynamic daily risk budget tightening after losses (tightens only; never increases hard max)
                </span>
              </label>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-[11px] text-slate-500">
                  {isApprover
                    ? 'Approver role authorized to update risk config (logged to audit chain).'
                    : 'Switch to Approver role to modify risk limits.'}
                </span>
                <button
                  type="button"
                  disabled={busy || !isApprover}
                  onClick={() =>
                    onUpdateRiskConfig({
                      defaultRiskPerTradePct: defaultRisk,
                      minReportedConfidenceThreshold: minConf,
                      preEventBlackoutMinutes: blackoutMin,
                      dynamicDailyRiskTighteningEnabled: dynamicTightening,
                    })
                  }
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  Save Risk Limits
                </button>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Order Execution & Closed Trade History */}
      <SectionCard
        title="Demo Order Ledger &amp; Idempotency"
        subtitle="Broker-reconciled demo order records with unique idempotency keys and duplicate protection"
      >
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Order ID</th>
                <th className="py-2 px-3">Pair / Side</th>
                <th className="py-2 px-3 text-right">Filled / Req</th>
                <th className="py-2 px-3 text-right">Fill / Slip</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3">Idempotency Key</th>
                <th className="py-2 pl-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {state.orders.map((ord) => (
                <tr key={ord.id}>
                  <td className="py-2.5 pr-3 font-mono font-medium text-slate-900">{ord.id}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-800">
                    {ord.instrument} {ord.direction}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {ord.filledUnits.toLocaleString()} / {ord.requestedUnits.toLocaleString()}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                    {ord.fillPrice} ({ord.slippagePips}p)
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusText tone={ord.status === 'FILLED' ? 'pass' : 'warn'}>{ord.status}</StatusText>
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                    {ord.idempotencyKey}
                  </td>
                  <td className="py-2.5 pl-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {formatTimeShort(ord.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {closedPositions.length > 0 ? (
          <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
            Completed demo positions today: {closedPositions.length} (Realized net{' '}
            {formatUsd(
              closedPositions.reduce((s, p) => s + (p.realizedPnlUsd ?? 0), 0),
              true
            )}
            ).
          </div>
        ) : null}
      </SectionCard>
    </div>
  );
}
