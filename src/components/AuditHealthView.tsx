import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { SectionCard, StatusText, formatTimeShort, formatUsd } from './ui.tsx';
import type { SystemStatePayload } from '../shared/types.ts';

interface AuditHealthViewProps {
  state: SystemStatePayload;
}

export function AuditHealthView({ state }: AuditHealthViewProps) {
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  const filteredEvents = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.recentAuditEvents.filter((ev) => {
      if (categoryFilter !== 'ALL' && ev.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        ev.summary.toLowerCase().includes(q) ||
        ev.action.toLowerCase().includes(q) ||
        ev.actor.toLowerCase().includes(q) ||
        (ev.entityId ?? '').toLowerCase().includes(q)
      );
    });
  }, [state.recentAuditEvents, query, categoryFilter]);

  const exportAuditJson = () => {
    const blob = new Blob([JSON.stringify(state.recentAuditEvents, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fx-autopilot-audit-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cb = state.costBudget;

  return (
    <div className="space-y-6">
      {/* Composite Health Score Drill-Down */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-7">
          <SectionCard
            title={`Composite Operational Health · ${state.health.compositeScore}/100`}
            subtitle={
              state.health.blocksNewOrders
                ? `CRITICAL BLOCK: ${state.health.blockingReasons.join(' | ')}`
                : 'Any single critical failure independently blocks new demo orders regardless of composite score.'
            }
          >
            <div className="divide-y divide-slate-100 text-xs">
              {state.health.components.map((c) => (
                <div key={c.key} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-900">{c.label}</div>
                    <div className="text-[11px] text-slate-500">{c.detail}</div>
                  </div>
                  <div className="flex items-center gap-3 font-mono tabular-nums">
                    <span className="text-slate-700">{c.score}/100</span>
                    <StatusText
                      tone={
                        c.status === 'HEALTHY' ? 'pass' : c.status === 'DEGRADED' ? 'warn' : 'veto'
                      }
                    >
                      {c.status}
                    </StatusText>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        {/* AI Cost & Token Budget */}
        <div className="xl:col-span-5">
          <SectionCard
            title="AI Cost &amp; Token Budget"
            subtitle="Hard daily spend cap triggers automatic graceful degradation — never lowers safety thresholds"
          >
            <div className="grid grid-cols-2 gap-4 pb-4 border-b border-slate-100 text-xs">
              <div>
                <div className="text-slate-500">Spent / Daily Cap</div>
                <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  {formatUsd(cb.spentTodayUsd)} / {formatUsd(cb.dailyCapUsd)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Tokens Today (In / Out)</div>
                <div className="text-lg font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  {cb.totalInputTokens.toLocaleString()} / {cb.totalOutputTokens.toLocaleString()}
                </div>
              </div>
            </div>
            <div className="pt-3 divide-y divide-slate-100 text-xs">
              {cb.byProvider.map((p) => (
                <div key={p.provider} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-slate-800">{p.provider}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {p.requests} req · {p.tokens.toLocaleString()} tok · {p.avgLatencyMs}ms
                    </div>
                  </div>
                  <span className="font-mono tabular-nums text-slate-700">
                    ${p.costUsd.toFixed(4)}
                  </span>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Immutable Chained Audit Ledger */}
      <SectionCard
        title={`Append-Only Hash-Chained Audit Trail (${state.auditChainLength} events)`}
        subtitle={
          state.auditValid
            ? 'SHA-256 chain integrity verified intact across all recorded events.'
            : 'WARNING: Audit chain tamper detected!'
        }
        action={
          <button
            type="button"
            onClick={exportAuditJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export JSON
          </button>
        }
      >
        <div className="flex flex-wrap items-center gap-3 mb-4 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search actor, action, entity ID, or summary..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 bg-white border border-slate-300 rounded-md"
          >
            <option value="ALL">All Categories</option>
            {[
              'DATA_INGESTION',
              'MODEL_CALL',
              'RISK_DECISION',
              'APPROVAL',
              'ORDER_EXECUTION',
              'POSITION_EVENT',
              'KILL_SWITCH',
              'MODE_CHANGE',
              'CONFIG_CHANGE',
              'SECURITY_BLOCK',
              'EXPERIMENT',
            ].map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto -mx-5 px-5 max-h-[460px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                <th className="py-2 pr-3">Seq</th>
                <th className="py-2 px-3">Timestamp</th>
                <th className="py-2 px-3">Category / Action</th>
                <th className="py-2 px-3">Summary</th>
                <th className="py-2 pl-3">Entry SHA-256</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredEvents.map((ev) => (
                <tr key={ev.id}>
                  <td className="py-2 pr-3 font-mono tabular-nums text-slate-500">#{ev.seq}</td>
                  <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {formatTimeShort(ev.timestamp)}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    <div className="font-medium text-slate-900">{ev.category}</div>
                    <div className="font-mono text-[11px] text-slate-500">{ev.action}</div>
                  </td>
                  <td className="py-2 px-3 text-slate-700">
                    {ev.summary}
                    <span className="text-slate-400 ml-1.5 font-mono text-[10px]">
                      ({ev.actorRole})
                    </span>
                  </td>
                  <td className="py-2 pl-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                    {ev.entryHash.slice(0, 12)}...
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
