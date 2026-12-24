import React from 'react';
import {RefreshCw, X} from 'lucide-react';
import {useApp} from '../context/AppContext';

export const SkeletonBlock: React.FC<{className?: string}> = ({className = ''}) => (
  <div className={`animate-pulse bg-wash ${className}`} aria-hidden="true" />
);

export const WidgetSkeleton: React.FC = () => (
  <div className="surface-card">
    <SkeletonBlock className="h-4 w-24" />
    <SkeletonBlock className="mt-3 h-10 w-32" />
    <SkeletonBlock className="mt-3 h-4 w-48" />
  </div>
);

export const ScreenSkeleton: React.FC = () => (
  <div className="space-y-10">
    <div>
      <SkeletonBlock className="h-4 w-40" />
      <SkeletonBlock className="mt-3 h-16 w-48" />
      <SkeletonBlock className="mt-4 h-4 w-full max-w-md" />
      <SkeletonBlock className="mt-2 h-4 w-2/3 max-w-sm" />
    </div>
    <div className="surface-card">
      <SkeletonBlock className="h-5 w-44" />
      <SkeletonBlock className="mt-4 h-40 w-full" />
    </div>
  </div>
);

/** Ошибка — это текст: что случилось и что с этим сделать. Без значков и рамок. */
export const ErrorState: React.FC<{
  message: string;
  onRetry: () => void;
  compact?: boolean;
}> = ({message, onRetry, compact = false}) => (
  <div role="alert" className={compact ? 'surface-card' : 'max-w-xl py-2'}>
    <p className={`font-bold text-danger ${compact ? 'text-sm' : 'section-title'}`}>
      Не загрузилось
    </p>
    <p className={`mt-1 text-ink ${compact ? 'text-sm' : 'text-base'}`}>{message}</p>
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onRetry();
      }}
      className={`link-action mt-2 inline-flex min-h-[44px] items-center gap-1.5 ${compact ? 'text-sm' : 'text-base'}`}
    >
      <RefreshCw className="h-4 w-4" />
      Попробовать ещё раз
    </button>
  </div>
);

export const EmptyState: React.FC<{
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({title, description, action}) => (
  <div className="max-w-xl py-2">
    <h3 className="section-title text-ink">{title}</h3>
    <p className="mt-1.5 text-base text-mute">{description}</p>
    {action && <div className="mt-4">{action}</div>}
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
        return (
          <div
            key={toast.id}
            role={toast.variant === 'error' ? 'alert' : 'status'}
            className={`animate-toast pointer-events-auto flex w-full max-w-md items-start gap-3 px-4 py-3 shadow-[0_6px_24px_rgba(0,0,0,0.25)] ${
              toast.variant === 'error' ? 'bg-danger text-white dark:text-black' : 'bg-ink text-paper'
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{toast.title}</p>
              {toast.description && <p className="mt-0.5 text-sm opacity-80">{toast.description}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Скрыть уведомление"
              className="-mt-1 -mr-2 flex h-9 w-9 shrink-0 items-center justify-center opacity-70 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
