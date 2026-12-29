import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap shrink-0 rounded-md transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer';
  const sizes = {
    sm: 'px-3 py-1.5 text-xs min-h-[34px]',
    md: 'px-4 py-2 text-sm min-h-[40px]',
    lg: 'px-5 py-2.5 text-sm min-h-[44px]',
  };
  const variants = {
    primary: 'bg-[#14532d] text-white hover:bg-[#166534]',
    secondary: 'bg-white text-[#111827] border border-[#d0d5dd] hover:bg-[#f9fafb]',
    danger: 'bg-[#dc2626] text-white hover:bg-[#b91c1c]',
    ghost: 'bg-transparent text-[#374151] hover:bg-[#eef0f3]',
  };

  return (
    <button
      type={type}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-[#1f2937]">
        {label}
        {required && <span className="text-[#dc2626] ml-0.5">*</span>}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-[#6b7280]">{hint}</p>}
      {error && (
        <p role="alert" className="text-xs text-[#b91c1c]">
          {error}
        </p>
      )}
    </div>
  );
}

const controlBase =
  'w-full rounded-md border border-[#d0d5dd] bg-white px-3 py-2 text-sm text-[#111827] placeholder:text-[#98a2b3] focus:border-[#14532d] focus:outline-none focus:ring-1 focus:ring-[#14532d] disabled:bg-[#f2f4f7] disabled:text-[#667085]';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...props }, ref) => (
    <input ref={ref} className={`${controlBase} min-h-[40px] ${className}`} {...props} />
  )
);
Input.displayName = 'Input';

export function Select({
  className = '',
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${controlBase} min-h-[40px] ${className}`} {...props}>
      {children}
    </select>
  );
}

export function Textarea({
  className = '',
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={`${controlBase} min-h-[76px] ${className}`} {...props} />;
}

export function Banner({
  tone = 'error',
  message,
  onDismiss,
}: {
  tone?: 'error' | 'success' | 'info' | 'warning';
  message: string;
  onDismiss?: () => void;
}) {
  const styles = {
    error: 'bg-[#fef2f2] border-[#fecaca] text-[#991b1b]',
    success: 'bg-[#f0fdf4] border-[#bbf7d0] text-[#166534]',
    warning: 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]',
    info: 'bg-[#f8fafc] border-[#e2e8f0] text-[#334155]',
  };
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-sm ${styles[tone]}`}
    >
      <Icon className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
      <span className="flex-1 leading-snug">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  size = 'md',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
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

  const widths = {
    sm: 'max-w-md',
    md: 'max-w-lg',
    lg: 'max-w-2xl',
    xl: 'max-w-4xl',
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`w-full ${widths[size]} rounded-lg border border-[#e4e7ec] bg-white shadow-xl my-auto`}>
        <div className="flex items-start justify-between gap-4 border-b border-[#e4e7ec] px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#111827]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-[#525d6d]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-[#525d6d] hover:bg-[#f2f4f7] hover:text-[#111827] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="max-h-[80vh] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  danger = false,
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} size="sm">
      <p className="text-sm text-[#374151] leading-relaxed">{description}</p>
      <div className="mt-5 flex items-center justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={loading}>
          Cancel
        </Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} disabled={loading}>
          {loading ? 'Working...' : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#d0d5dd] bg-white px-6 py-12 text-center">
      <p className="text-sm font-semibold text-[#111827]">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-[#525d6d]">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="w-full overflow-hidden rounded-lg border border-[#e4e7ec] bg-white">
      <div className="divide-y divide-[#eef0f3]">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div key={rIdx} className="flex items-center gap-4 px-4 py-3.5">
            {Array.from({ length: cols }).map((__, cIdx) => (
              <div
                key={cIdx}
                className="h-3.5 flex-1 rounded bg-[#eef0f3] animate-pulse"
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

export function PaginationBar({
  limit,
  offset,
  total,
  onPageChange,
}: {
  limit: number;
  offset: number;
  total: number;
  onPageChange: (nextOffset: number) => void;
}) {
  if (total <= 0) return null;
  const start = offset + 1;
  const end = Math.min(offset + limit, total);
  const canPrev = offset > 0;
  const canNext = offset + limit < total;

  return (
    <div className="flex items-center justify-between gap-4 border-t border-[#e4e7ec] px-4 py-3 text-xs text-[#525d6d]">
      <span className="tabular-nums">
        Showing {start}–{end} of {total}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={!canPrev}
          onClick={() => onPageChange(Math.max(0, offset - limit))}
        >
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={!canNext}
          onClick={() => onPageChange(offset + limit)}
        >
          Next
        </Button>
      </div>
    </div>
  );
}

export function SegmentedTabs<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div className="inline-flex items-center gap-1 rounded-md border border-[#e4e7ec] bg-[#f2f4f7] p-1">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              active
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#525d6d] hover:text-[#111827]'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
