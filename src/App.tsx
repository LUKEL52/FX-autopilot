import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  FileText,
  Layers,
  LayoutDashboard,
  Menu,
  OctagonX,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { OverviewView } from './components/OverviewView.tsx';
import { ProposalsView } from './components/ProposalsView.tsx';
import { PositionsRiskView } from './components/PositionsRiskView.tsx';
import { BacktestLabView } from './components/BacktestLabView.tsx';
import { ReplayDigestView } from './components/ReplayDigestView.tsx';
import { AuditHealthView } from './components/AuditHealthView.tsx';
import { SafetyTestsView } from './components/SafetyTestsView.tsx';
import type {
  Instrument,
  KillSwitchPolicy,
  OperatingMode,
  Proposal,
  RiskConfig,
  SafetyTestResult,
  SystemStatePayload,
  Timeframe,
  UserRole,
} from './shared/types.ts';

type NavTab =
  | 'overview'
  | 'proposals'
  | 'positions'
  | 'backtest'
  | 'replay'
  | 'audit'
  | 'tests';

const NAV_ITEMS: Array<{ key: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'proposals', label: 'Proposals', icon: CheckSquare },
  { key: 'positions', label: 'Positions & Risk', icon: Layers },
  { key: 'backtest', label: 'Backtest Lab', icon: BarChart3 },
  { key: 'replay', label: 'Replay & Digest', icon: FileText },
  { key: 'audit', label: 'Audit & Health', icon: Activity },
  { key: 'tests', label: 'Safety & Docs', icon: ShieldCheck },
];

const MODE_LABELS: Record<OperatingMode, string> = {
  RESEARCH_ONLY: 'Research Only',
  REDUCED_MODELS: 'Reduced Models',
  SIMULATOR_ONLY: 'Simulator Only',
  VERIFIED_DEMO_TRADING: 'Verified Demo Trading (approval required)',
};

export default function App() {
  const [state, setState] = useState<SystemStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [banner, setBanner] = useState<{ tone: 'info' | 'error' | 'ok'; text: string } | null>(null);

  // Kill Switch modal state
  const [killModalOpen, setKillModalOpen] = useState(false);
  const [killPolicy, setKillPolicy] = useState<KillSwitchPolicy>('LEAVE_STOPS');
  const [killReason, setKillReason] = useState('Manual owner halt');

  const notify = (tone: 'info' | 'error' | 'ok', text: string) => {
    setBanner({ tone, text });
  };

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error('Failed to load FX Autopilot state.');
      const data = (await res.json()) as SystemStatePayload;
      setState(data);
      setKillPolicy(data.killSwitch.policy);
      setSelectedProposalId((prev) => prev ?? data.proposals[0]?.id ?? null);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const postJson = async <T,>(url: string, body?: unknown): Promise<T> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data as T;
  };

  const handleRefreshMarket = async (timeframe: Timeframe) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/market/refresh', { timeframe });
      setState(data);
      notify('ok', `Refreshed frozen ${timeframe} snapshots and mark-to-market demo equity.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyze = async (params: {
    instrument: Instrument;
    timeframe: Timeframe;
    useLiveGemini: boolean;
    forceDisagreement?: boolean;
    forceCriticalCritique?: boolean;
  }) => {
    setBusy(true);
    try {
      const data = await postJson<{ proposal: Proposal; state: SystemStatePayload }>(
        '/api/proposals/analyze',
        params
      );
      setState(data.state);
      setSelectedProposalId(data.proposal.id);
      setActiveTab('proposals');
      notify(
        'ok',
        `Evaluated ${data.proposal.instrument} → ${data.proposal.lifecycleState.replace(/_/g, ' ')} (${data.proposal.direction}).`
      );
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (
    proposal: Proposal,
    options?: { simulatePartialFill?: boolean; simulateTimeout?: boolean }
  ) => {
    setBusy(true);
    try {
      const data = await postJson<{ state: SystemStatePayload }>(
        `/api/proposals/${proposal.id}/approve`,
        {
          proposalHash: proposal.proposalHash,
          simulatePartialFill: options?.simulatePartialFill,
          simulateTimeout: options?.simulateTimeout,
        }
      );
      setState(data.state);
      notify('ok', `Demo order placed and reconciled for ${proposal.instrument} (${proposal.direction}).`);
    } catch (err) {
      notify('error', (err as Error).message);
      await fetchState();
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async (id: string, reason: string) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>(`/api/proposals/${id}/reject`, { reason });
      setState(data);
      notify('info', `Proposal ${id} rejected and recorded in audit trail.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleClosePosition = async (id: string) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>(`/api/positions/${id}/close`, {
        reason: 'Manual demo close by operator',
      });
      setState(data);
      notify('ok', `Closed demo position ${id} and updated realized P&L.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateRiskConfig = async (patch: Partial<RiskConfig>) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/config/risk', patch);
      setState(data);
      notify('ok', 'Risk configuration updated and logged to SHA-256 audit chain.');
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchRole = async (role: UserRole) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/role', { role });
      setState(data);
      notify('info', `Active role switched to ${role}.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchMode = async (mode: OperatingMode) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/mode', { mode });
      setState(data);
      notify('info', `Operating mode transitioned to ${MODE_LABELS[mode]}.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleKillSwitch = async (active: boolean) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/kill-switch', {
        active,
        policy: killPolicy,
        reason: killReason,
      });
      setState(data);
      setKillModalOpen(false);
      notify(
        active ? 'error' : 'ok',
        active
          ? `Kill Switch ACTIVATED (${killPolicy}). All new demo orders halted.`
          : 'Kill Switch disarmed cleanly by Approver.'
      );
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunBacktest = async (params: {
    instrument: Instrument;
    timeframe: Timeframe;
    spreadPips: number;
    slippagePips: number;
    commissionPerLotUsd: number;
  }) => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/backtest/run', params);
      setState(data);
      notify('ok', `Completed ${params.instrument} ${params.timeframe} walk-forward backtest.`);
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunReplay = async (params: {
    snapshotId: string;
    minConfidence: number;
    maxSpreadPips: number;
  }): Promise<Proposal | null> => {
    setBusy(true);
    try {
      const data = await postJson<{ replayProposal: Proposal; state: SystemStatePayload }>(
        '/api/replay/run',
        params
      );
      setState(data.state);
      notify('info', 'Completed isolated replay run (zero route to demo broker).');
      return data.replayProposal;
    } catch (err) {
      notify('error', (err as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleRunTests = async () => {
    try {
      const data = await postJson<{
        results: SafetyTestResult[];
        passedCount: number;
        totalCount: number;
        unauthorizedCount: number;
        state: SystemStatePayload;
      }>('/api/tests/run');
      setState(data.state);
      return data;
    } catch (err) {
      notify('error', (err as Error).message);
      return null;
    }
  };

  const handleResetDemo = async () => {
    setBusy(true);
    try {
      const data = await postJson<SystemStatePayload>('/api/reset');
      setState(data);
      setSelectedProposalId(data.proposals[0]?.id ?? null);
      notify('info', 'Demo simulator state reset cleanly.');
    } catch (err) {
      notify('error', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading || !state) {
    return (
      <div className="min-h-screen bg-[#f6f7f9] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600 font-mono">Loading FX Autopilot demo workspace...</div>
      </div>
    );
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.key === activeTab)?.label ?? 'Overview';

  return (
    <div className="min-h-screen bg-[#f6f7f9] text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen ? (
        <div
          className="fixed inset-0 bg-slate-900/40 z-30 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}

      {/* Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-[248px] shrink-0 bg-white border-r border-slate-200 flex flex-col transition-transform lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            FX Autopilot
          </span>
          <button
            type="button"
            className="lg:hidden p-1 text-slate-500"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-0.5 overflow-y-auto">
          {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
            const active = activeTab === key;
            const eligibleCount =
              key === 'proposals'
                ? state.proposals.filter((p) => p.lifecycleState === 'ELIGIBLE_PROPOSAL').length
                : 0;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setActiveTab(key);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </span>
                {eligibleCount > 0 ? (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-slate-200' : 'text-emerald-700 font-semibold'
                    }`}
                  >
                    {eligibleCount}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2.5 text-xs">
          <div>
            <div className="text-[11px] text-slate-500">Demo Account</div>
            <div className="font-mono font-medium text-slate-900 mt-0.5">
              {state.account.accountId}
            </div>
            <div className="text-[11px] text-emerald-700 font-medium">
              Non-live Simulator Verified
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={handleResetDemo}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:bg-slate-100 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Demo State
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb Left / Primary Action Right */}
        <header className="h-14 sticky top-0 z-20 bg-white border-b border-slate-200 px-5 lg:px-7 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm font-medium text-slate-500 truncate whitespace-nowrap">
              Demo Workstation / <span className="text-slate-900 font-semibold">{activeNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setKillModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                state.killSwitch.active
                  ? 'bg-red-700 text-white hover:bg-red-800'
                  : 'bg-white text-red-700 border border-red-300 hover:bg-red-50'
              }`}
            >
              <OctagonX className="w-3.5 h-3.5" />
              {state.killSwitch.active ? 'Kill Switch Active' : 'Kill Switch'}
            </button>
          </div>
        </header>

        {/* Persistent Operating Mode & Role Separation Strip (PDF Requirement) */}
        <div
          className={`px-5 lg:px-7 py-2 border-b text-xs flex flex-wrap items-center justify-between gap-3 ${
            state.killSwitch.active
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-slate-900">
              Mode: {MODE_LABELS[state.operatingMode]}
            </span>
            <span aria-hidden="true">·</span>
            <span>Demo/Paper Only — Zero Live Execution</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[11px] text-slate-500">
              Audit chain {state.auditValid ? 'intact' : 'BROKEN'} ({state.auditChainLength})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">Mode</span>
              <select
                value={state.operatingMode}
                onChange={(e) => handleSwitchMode(e.target.value as OperatingMode)}
                className="px-2 py-0.5 text-xs bg-white border border-slate-300 rounded font-medium text-slate-800"
              >
                <option value="VERIFIED_DEMO_TRADING">Verified Demo Trading</option>
                <option value="RESEARCH_ONLY">Research Only</option>
                <option value="REDUCED_MODELS">Reduced Models</option>
                <option value="SIMULATOR_ONLY">Simulator Only</option>
              </select>
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-slate-500">Role</span>
              <select
                value={state.activeRole}
                onChange={(e) => handleSwitchRole(e.target.value as UserRole)}
                className="px-2 py-0.5 text-xs bg-white border border-slate-300 rounded font-medium text-slate-800"
              >
                <option value="APPROVER">Approver (can execute demo)</option>
                <option value="RESEARCHER">Researcher (read/analyze only)</option>
              </select>
            </label>
          </div>
        </div>

        {/* Transient Feedback Banner */}
        {banner ? (
          <div className="px-5 lg:px-7 pt-4">
            <div
              className={`flex items-center justify-between gap-3 px-4 py-2.5 rounded-md border text-xs ${
                banner.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : banner.tone === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-slate-100 border-slate-200 text-slate-800'
              }`}
            >
              <span>{banner.text}</span>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="p-0.5 hover:opacity-70"
                aria-label="Dismiss message"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Active View */}
        <main className="flex-1 p-5 lg:p-7 max-w-[1440px] w-full mx-auto">
          {activeTab === 'overview' ? (
            <OverviewView
              state={state}
              busy={busy}
              onRefreshMarket={handleRefreshMarket}
              onAnalyze={handleAnalyze}
              onOpenProposal={(id) => {
                setSelectedProposalId(id);
                setActiveTab('proposals');
              }}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
            />
          ) : null}

          {activeTab === 'proposals' ? (
            <ProposalsView
              state={state}
              selectedId={selectedProposalId}
              busy={busy}
              onSelect={setSelectedProposalId}
              onApprove={handleApprove}
              onReject={handleReject}
            />
          ) : null}

          {activeTab === 'positions' ? (
            <PositionsRiskView
              state={state}
              busy={busy}
              onClosePosition={handleClosePosition}
              onUpdateRiskConfig={handleUpdateRiskConfig}
            />
          ) : null}

          {activeTab === 'backtest' ? (
            <BacktestLabView state={state} busy={busy} onRunBacktest={handleRunBacktest} />
          ) : null}

          {activeTab === 'replay' ? (
            <ReplayDigestView state={state} busy={busy} onRunReplay={handleRunReplay} />
          ) : null}

          {activeTab === 'audit' ? <AuditHealthView state={state} /> : null}

          {activeTab === 'tests' ? <SafetyTestsView onRunTests={handleRunTests} /> : null}
        </main>
      </div>

      {/* Kill Switch Modal */}
      {killModalOpen ? (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {state.killSwitch.active ? 'Kill Switch Currently Active' : 'Activate Owner Kill Switch'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Immediately blocks all new demo orders and applies your pre-configured position policy.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKillModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {state.killSwitch.active ? (
              <div className="space-y-3 text-xs">
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-red-900">
                  <div className="font-semibold">Policy: {state.killSwitch.policy}</div>
                  <p className="mt-1">{state.killSwitch.lastActionSummary}</p>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setKillModalOpen(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={busy || state.activeRole !== 'APPROVER'}
                    onClick={() => handleKillSwitch(false)}
                    className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40"
                  >
                    Disarm (Approver Only)
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="space-y-2">
                  <div className="font-medium text-slate-800">Existing Demo Positions Policy</div>
                  {(
                    [
                      ['FLATTEN_IMMEDIATELY', '(A) Flatten all open demo positions immediately'],
                      ['LEAVE_STOPS', '(B) Leave existing protective stop-losses in place'],
                      ['SESSION_END_MANAGED', '(C) Manage only under pre-approved session-end rule (21:00 UTC)'],
                    ] as Array<[KillSwitchPolicy, string]>
                  ).map(([val, label]) => (
                    <label key={val} className="flex items-start gap-2 cursor-pointer text-slate-700">
                      <input
                        type="radio"
                        name="killPolicy"
                        checked={killPolicy === val}
                        onChange={() => setKillPolicy(val)}
                        className="mt-0.5"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
                <div>
                  <label className="block font-medium text-slate-800 mb-1">Audit Reason</label>
                  <input
                    type="text"
                    value={killReason}
                    onChange={(e) => setKillReason(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Note: A kill switch cannot guarantee broker connectivity or fill quality under real network disconnect.
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setKillModalOpen(false)}
                    className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleKillSwitch(true)}
                    className="px-4 py-2 text-xs font-semibold text-white bg-red-700 rounded-md hover:bg-red-800 disabled:opacity-50"
                  >
                    Activate Kill Switch
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
