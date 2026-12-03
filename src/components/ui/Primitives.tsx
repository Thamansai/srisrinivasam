import React, { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Info,
  X,
  XCircle,
} from 'lucide-react';

export function PageHeader({
  title,
  description,
  actions,
  tabs,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  tabs?: React.ReactNode;
}) {
  return (
    <div className="mb-6 border-b border-[#D9DEE7] pb-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#172033]">{title}</h1>
          {description && <p className="mt-1 text-sm text-[#667085]">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
      </div>
      {tabs && <div className="mt-4">{tabs}</div>}
    </div>
  );
}

export function KpiCard({
  label,
  value,
  subtext,
  tooltip,
  onDrillDown,
  drillDownLabel,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  subtext: string;
  tooltip?: string;
  onDrillDown?: () => void;
  drillDownLabel?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
}) {
  const valueTone =
    tone === 'positive'
      ? 'text-[#166534]'
      : tone === 'warning'
        ? 'text-[#92400E]'
        : tone === 'danger'
          ? 'text-[#B42318]'
          : 'text-[#172033]';

  return (
    <div className="flex flex-col justify-between rounded-xl border border-[#D9DEE7] bg-white p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-medium text-[#667085]">{label}</span>
          {tooltip && (
            <span title={tooltip} className="text-[#667085] cursor-help" aria-label={tooltip}>
              <Info className="h-3.5 w-3.5" />
            </span>
          )}
        </div>
        <div className={`mt-2 text-2xl sm:text-[26px] font-semibold tracking-tight tabular-nums ${valueTone}`}>
          {value}
        </div>
        <p className="mt-1.5 text-xs text-[#667085] leading-relaxed">{subtext}</p>
      </div>
      {onDrillDown && (
        <button
          type="button"
          onClick={onDrillDown}
          className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:text-[#2563EB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] w-fit whitespace-nowrap"
        >
          <span>{drillDownLabel || 'View records'}</span>
          <ArrowRight className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function StatusTag({
  status,
  label,
}: {
  status: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  label: string;
}) {
  const styles = {
    success: 'text-[#166534] bg-[#F0FDF4] border-[#BBF7D0]',
    warning: 'text-[#92400E] bg-[#FFFBEB] border-[#FDE68A]',
    danger: 'text-[#B42318] bg-[#FEF3F2] border-[#FECACA]',
    info: 'text-[#1D4ED8] bg-[#EFF6FF] border-[#BFDBFE]',
    neutral: 'text-[#3D4A63] bg-[#F4F6F8] border-[#D9DEE7]',
  }[status];

  const Icon =
    status === 'success'
      ? CheckCircle2
      : status === 'warning'
        ? AlertTriangle
        : status === 'danger'
          ? XCircle
          : status === 'info'
            ? Info
            : Clock;

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${styles}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function DetailDrawer({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
  widthClass = 'max-w-xl',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  widthClass?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-[#172033]/35 transition-opacity duration-150" onClick={onClose} />
      <div className={`relative z-10 flex h-full w-full ${widthClass} flex-col bg-white border-l border-[#D9DEE7] shadow-xl`}>
        <div className="flex items-start justify-between gap-4 border-b border-[#D9DEE7] px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-[#172033]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#667085]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="rounded-lg p-2 text-[#667085] hover:bg-[#F4F6F8] hover:text-[#172033] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && (
          <div className="border-t border-[#D9DEE7] bg-[#F4F6F8]/60 px-6 py-4 flex items-center justify-end gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'primary',
  disabled = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="fixed inset-0 bg-[#172033]/40" onClick={onCancel} />
      <div className="relative z-10 w-full max-w-md rounded-2xl border border-[#D9DEE7] bg-white p-6 shadow-xl">
        <h3 className="text-lg font-semibold text-[#172033]">{title}</h3>
        <p className="mt-2 text-sm text-[#3D4A63] leading-relaxed">{description}</p>
        {children && <div className="mt-4">{children}</div>}
        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 rounded-lg border border-[#D9DEE7] bg-white px-4 text-sm font-medium text-[#3D4A63] hover:bg-[#F4F6F8] whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onConfirm}
            className={`h-10 rounded-lg px-4 text-sm font-medium text-white whitespace-nowrap disabled:opacity-50 ${
              tone === 'danger' ? 'bg-[#B42318] hover:bg-[#991B1B]' : 'bg-[#1D4ED8] hover:bg-[#2563EB]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D9DEE7] bg-white px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1D4ED8]">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="mt-3 text-base font-semibold text-[#172033]">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[#667085]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: { type: 'success' | 'warning' | 'error'; message: string; actionLabel?: string; onAction?: () => void } | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;
  const styles = {
    success: 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]',
    warning: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]',
    error: 'border-[#FECACA] bg-[#FEF3F2] text-[#B42318]',
  }[toast.type];

  return (
    <div className={`fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-3 rounded-xl border px-4 py-3 shadow-lg ${styles}`} role="status">
      <span className="text-sm font-medium flex-1">{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button
          type="button"
          onClick={toast.onAction}
          className="text-xs font-semibold underline whitespace-nowrap"
        >
          {toast.actionLabel}
        </button>
      )}
      <button type="button" onClick={onDismiss} aria-label="Dismiss message" className="p-1 opacity-75 hover:opacity-100">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
