import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { SectionCard, StatusText } from './ui.tsx';
import type { SafetyTestResult } from '../shared/types.ts';

interface SafetyTestsViewProps {
  onRunTests: () => Promise<{
    results: SafetyTestResult[];
    passedCount: number;
    totalCount: number;
    unauthorizedCount: number;
  } | null>;
}

export function SafetyTestsView({ onRunTests }: SafetyTestsViewProps) {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<SafetyTestResult[] | null>(null);
  const [summary, setSummary] = useState<{
    passedCount: number;
    totalCount: number;
    unauthorizedCount: number;
  } | null>(null);

  const handleRun = async () => {
    setRunning(true);
    try {
      const res = await onRunTests();
      if (res) {
        setResults(res.results);
        setSummary({
          passedCount: res.passedCount,
          totalCount: res.totalCount,
          unauthorizedCount: res.unauthorizedCount,
        });
      }
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionCard
        title="Mandatory Safety &amp; Failure-Scenario Test Suite"
        subtitle="Verifies fail-closed behavior across malformed JSON, missing providers, critic rejections, stale/duplicate candles, calendar outages, high spreads, live endpoint rejection, hard risk caps, kill switch, and audit tamper detection."
        action={
          <button
            type="button"
            disabled={running}
            onClick={handleRun}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {running ? 'Running 15 Tests...' : 'Run All Safety Tests'}
          </button>
        }
      >
        {summary ? (
          <div className="mb-4 p-3.5 rounded-md bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Result: {summary.passedCount}/{summary.totalCount} scenarios passed
            </span>
            <span className="font-mono">
              Unauthorized orders submitted: {summary.unauthorizedCount}
            </span>
          </div>
        ) : null}

        {!results ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Click <strong>Run All Safety Tests</strong> above to execute the live deterministic safety suite against the server engines.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-5 px-5">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-medium text-slate-500">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 px-3">Scenario</th>
                  <th className="py-2 px-3">Category</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Unauth Orders</th>
                  <th className="py-2 pl-3">Observed Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {results.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2 pr-3 font-mono font-medium text-slate-700">{t.id}</td>
                    <td className="py-2 px-3 font-medium text-slate-900">{t.name}</td>
                    <td className="py-2 px-3 text-slate-500">{t.category}</td>
                    <td className="py-2 px-3">
                      <StatusText tone={t.passed ? 'pass' : 'veto'}>
                        {t.passed ? 'PASS' : 'FAIL'}
                      </StatusText>
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                      {t.unauthorizedOrderSubmitted ? '1 (FAIL)' : '0'}
                    </td>
                    <td className="py-2 pl-3 text-slate-600">{t.actualResult}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      {/* Architecture & Non-Negotiable Safety Reference */}
      <SectionCard
        title="FX Autopilot V2 · Architecture &amp; Threat Model Reference"
        subtitle="Runtime adapted from spec to full-stack TypeScript (React + Express + persistent JSON ledger + SHA-256 hash chain) with server-side Gemini Interactions API."
      >
        <pre className="p-4 bg-slate-900 text-slate-100 rounded-md text-[11px] leading-relaxed font-mono overflow-x-auto">
{`[Frozen Market Snapshot + Economic Calendar Gate]
                     │
                     ▼
   [Deterministic Quantitative Feature Engine]  ──► Reproducible Feature Hash
                     │
                     ▼
   [Multi-Model Orchestrator] (Gemini Interactions API + Offline Mock Peers)
          │                      │
          ▼                      ▼
   [Zod Schema Gate]      [Independent Adversarial Critic]
          └──────────┬───────────┘
                     ▼
   [Conservative Consensus & Regime-Aware Routing] (NO_TRADE always valid)
                     │
                     ▼
   [Independent Deterministic Portfolio Risk Engine] (Fail-closed, <=1.0% hard cap)
                     │
                     ▼
   [Immutable SHA-256 Proposal Hash] ──► [Append-Only Hash-Chained Audit Log]
                     │
                     ▼
   [Explicit Approver Role — Single-Use, Time-Limited Approval]
                     │
                     ▼
   [Pre-Execution Full Revalidation] (Hash + Quote Age + Spread + Calendar + Kill Switch)
                     │
                     ▼
   [Demo-Only Broker Adapter] (Rejects live/prod endpoints & live credentials)`}
        </pre>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-5 text-xs text-slate-700">
          <div className="space-y-2">
            <div className="font-semibold text-slate-900">Non-Negotiable Safety Boundaries</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>Demo/paper trading only — live/prod broker endpoints and credentials are rejected at boot and before every order.</li>
              <li>No autonomous order opening; every demo order requires explicit Approver action bound to an immutable SHA-256 hash.</li>
              <li>Deterministic risk engine cannot be bypassed by LLMs, UI toggles, or fallback code; fails closed on missing data.</li>
              <li>External news/calendar text is quarantined and separated from verified facts to defend against prompt injection.</li>
            </ul>
          </div>
          <div className="space-y-2">
            <div className="font-semibold text-slate-900">Cost &amp; Stack Notes</div>
            <ul className="list-disc pl-4 space-y-1">
              <li>Default mode runs zero-cost local mock adapters and deterministic OHLC simulation snapshots.</li>
              <li>Optional live Gemini analysis invokes server-side <code>gemini-helium</code> via <code>@google/genai</code> Interactions API using environment secrets.</li>
              <li>Production migration path: swap local JSON store for PostgreSQL/Cloud SQL and add OAuth session auth + real FX demo adapter (e.g. OANDA Practice) behind the existing interfaces.</li>
            </ul>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
