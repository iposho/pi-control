import React from 'react';
import {AlertCircle, RefreshCw, Inbox, CheckCircle2, Info, X} from 'lucide-react';
import {useApp} from '../context/AppContext';

export const SkeletonBlock: React.FC<{className?: string}> = ({className = ''}) => (
  <div
    className={`animate-pulse rounded-xl bg-slate-200/80 dark:bg-white/[0.07] ${className}`}
    aria-hidden="true"
  />
);

export const WidgetSkeleton: React.FC = () => (
  <div className="surface-card rounded-[22px] p-5">
    <div className="flex items-center justify-between">
      <SkeletonBlock className="h-4 w-24" />
      <SkeletonBlock className="h-6 w-6 rounded-lg" />
    </div>
    <SkeletonBlock className="mt-4 h-9 w-28" />
    <div className="mt-4 grid grid-cols-2 gap-3">
      <SkeletonBlock className="h-10 w-full" />
      <SkeletonBlock className="h-10 w-full" />
    </div>
  </div>
);

export const ScreenSkeleton: React.FC = () => (
  <div className="space-y-4">
    <div className="surface-card rounded-[22px] p-5">
      <SkeletonBlock className="h-4 w-32" />
      <SkeletonBlock className="mt-4 h-10 w-40" />
      <div className="mt-5 grid grid-cols-2 gap-3">
        <SkeletonBlock className="h-16 w-full" />
        <SkeletonBlock className="h-16 w-full" />
      </div>
    </div>
    <div className="surface-card rounded-[22px] p-5">
      <SkeletonBlock className="h-4 w-44" />
      <SkeletonBlock className="mt-4 h-44 w-full" />
    </div>
  </div>
);

export const ErrorState: React.FC<{
  message: string;
  onRetry: () => void;
  compact?: boolean;
}> = ({message, onRetry, compact = false}) => (
  <div
    className={`surface-card flex flex-col items-center justify-center rounded-[22px] text-center ${
      compact ? 'p-4' : 'px-6 py-10'
    }`}
  >
    <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-red-500/12 text-red-600 dark:text-red-400">
      <AlertCircle className="h-5 w-5" />
    </div>
    <p className="mt-3 text-sm font-medium text-slate-900 dark:text-[#EEF2F6]">
      Ошибка загрузки
    </p>
    <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
      {message}
    </p>
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onRetry();
      }}
      className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-[12px] bg-[#0D9488] px-4 py-2 text-sm font-medium text-white transition-transform active:scale-[0.98] dark:bg-[#14B8A6] dark:text-[#071513]"
    >
      <RefreshCw className="h-4 w-4" />
      Повторить
    </button>
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({title, description, action}) => (
  <div className="surface-card flex flex-col items-center justify-center rounded-[22px] px-6 py-10 text-center">
    <div className="flex h-12 w-12 items-center justify-center rounded-[16px] bg-slate-100 text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
      <Inbox className="h-6 w-6" />
    </div>
    <h3 className="mt-3.5 text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
      {title}
    </h3>
    <p className="mt-1 max-w-xs text-sm leading-relaxed text-slate-500 dark:text-slate-400">
      {description}
    </p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);

export const ToastContainer: React.FC = () => {
  const {toasts, dismissToast} = useApp();
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4 pt-safe"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.variant === 'success'
            ? CheckCircle2
            : toast.variant === 'error'
              ? AlertCircle
              : Info;
        const iconColor =
          toast.variant === 'success'
            ? 'text-emerald-600 dark:text-emerald-400'
            : toast.variant === 'error'
              ? 'text-red-600 dark:text-red-400'
              : 'text-[#0D9488] dark:text-[#2DD4BF]';

        return (
          <div
            key={toast.id}
            className="animate-toast surface-card pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-[18px] px-4 py-3.5 ring-1 ring-slate-900/5 dark:ring-white/[0.06]"
          >
            <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
                {toast.title}
              </p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Скрыть уведомление"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
