import type { ReactNode } from 'react';

export function formatUsd(val: number, showSign = false): string {
  const abs = Math.abs(val);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (val < 0) return `-$${formatted}`;
  if (showSign && val > 0) return `+$${formatted}`;
  return `$${formatted}`;
}

export function formatTimeShort(iso: string): string {
  try {
    return new Date(iso).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  } catch {
    return iso;
  }
}

export function StatusText({
  tone,
  children,
}: {
  tone: 'pass' | 'warn' | 'veto' | 'neutral';
  children: ReactNode;
}) {
  const cls =
    tone === 'pass'
      ? 'text-emerald-700 font-medium'
      : tone === 'warn'
        ? 'text-amber-700 font-medium'
        : tone === 'veto'
          ? 'text-red-700 font-medium'
          : 'text-slate-600 font-medium';
  return <span className={`${cls} text-xs whitespace-nowrap`}>{children}</span>;
}

export function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-white border border-slate-200 rounded-lg ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-200">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 tracking-tight">{title}</h2>
          {subtitle ? <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}
