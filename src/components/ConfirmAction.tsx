import React, {useCallback, useEffect, useRef, useState} from 'react';
import {AlertCircle, AlertTriangle, CheckCircle2, Clock, X} from 'lucide-react';
import type {JobInfo} from '../api/client';

export interface ConfirmActionProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  requireHold?: boolean;
  holdDurationMs?: number;
  loading?: boolean;
  /** Ход выполнения долгой задачи (если действие асинхронное через api.jobs.get) */
  job?: JobInfo | null;
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}

const JOB_STATUS_LABEL: Record<JobInfo['status'], string> = {
  queued: 'В очереди',
  running: 'Выполняется',
  done: 'Завершено',
  failed: 'Ошибка',
};

export const ConfirmAction: React.FC<ConfirmActionProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Подтвердить',
  cancelLabel = 'Отмена',
  danger = true,
  requireHold = false,
  holdDurationMs = 2000,
  loading = false,
  job = null,
  onConfirm,
  onClose,
}) => {
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const triggeredRef = useRef<boolean>(false);

  const cancelHold = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsHolding(false);
    setHoldProgress(0);
    triggeredRef.current = false;
  }, []);

  useEffect(() => {
    if (!open) {
      cancelHold();
    }
  }, [open, cancelHold]);

  const canClose = !loading;

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && canClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, canClose, onClose]);

  const startHold = () => {
    if (loading || job || triggeredRef.current) return;
    setIsHolding(true);
    startTimeRef.current = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTimeRef.current;
      const pct = Math.min(100, (elapsed / holdDurationMs) * 100);
      setHoldProgress(pct);

      if (pct >= 100) {
        triggeredRef.current = true;
        setIsHolding(false);
        rafRef.current = null;
        void onConfirm();
        return;
      }
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
  };

  if (!open) return null;

  const remainingSec = Math.max(
    0,
    ((100 - holdProgress) / 100) * (holdDurationMs / 1000)
  ).toFixed(1);

  const jobInProgress = job && (job.status === 'queued' || job.status === 'running');
  const jobProgressPct =
    job?.status === 'queued'
      ? 25
      : job?.status === 'running'
        ? 68
        : job?.status === 'done'
          ? 100
          : 100;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
    >
      <div
        className="animate-backdrop fixed inset-0 bg-black/60 backdrop-blur-sm"
        onClick={() => canClose && onClose()}
      />

      <div className="animate-sheet-up surface-card relative z-10 w-full max-w-md rounded-t-[24px] px-5 pt-3 pb-6 sm:rounded-[24px] pb-safe">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />

        {job ? (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${
                    job.status === 'done'
                      ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                      : job.status === 'failed'
                        ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                        : 'bg-[#0D9488]/12 text-[#0D9488] dark:bg-[#14B8A6]/15 dark:text-[#2DD4BF]'
                  }`}
                >
                  {job.status === 'done' ? (
                    <CheckCircle2 className="h-5 w-5" />
                  ) : job.status === 'failed' ? (
                    <AlertCircle className="h-5 w-5" />
                  ) : (
                    <Clock className="h-5 w-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h2
                    id="confirm-action-title"
                    className="text-lg font-semibold leading-snug text-slate-900 dark:text-[#EEF2F6]"
                  >
                    {title}
                  </h2>
                  <p
                    className={`mt-0.5 text-xs font-medium ${
                      job.status === 'done'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : job.status === 'failed'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-[#0D9488] dark:text-[#2DD4BF]'
                    }`}
                  >
                    {JOB_STATUS_LABEL[job.status]}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Закрыть"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5">
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-white/[0.07]">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    job.status === 'done'
                      ? 'bg-emerald-500'
                      : job.status === 'failed'
                        ? 'bg-red-500'
                        : 'bg-[#0D9488] dark:bg-[#14B8A6]'
                  }`}
                  style={{width: `${jobProgressPct}%`}}
                />
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {job.message}
              </p>
              <p className="mt-1.5 font-mono-data text-[11px] text-slate-400 dark:text-slate-500">
                Задача {job.id}
              </p>
            </div>

            <div className="mt-6 pb-5">
              <button
                type="button"
                onClick={onClose}
                className={`min-h-[48px] w-full rounded-[14px] px-5 py-3 text-[15px] font-medium transition-colors ${
                  jobInProgress
                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-white/[0.07] dark:text-slate-200'
                    : 'bg-[#0D9488] font-semibold text-white dark:bg-[#14B8A6] dark:text-[#071513]'
                }`}
              >
                {jobInProgress ? 'Свернуть в фон' : 'Готово'}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] ${
                    danger
                      ? 'bg-red-500/12 text-red-600 dark:text-red-400'
                      : 'bg-amber-500/12 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <h2
                  id="confirm-action-title"
                  className="text-lg font-semibold leading-snug text-slate-900 dark:text-[#EEF2F6]"
                >
                  {title}
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                aria-label="Закрыть"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[12px] text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-white/5 dark:hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">
              {description}
            </p>

            <div className="mt-6 flex flex-col gap-2.5">
              {requireHold ? (
                <button
                  type="button"
                  disabled={loading}
                  onPointerDown={startHold}
                  onPointerUp={cancelHold}
                  onPointerLeave={cancelHold}
                  onPointerCancel={cancelHold}
                  onKeyDown={(e) => {
                    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
                      e.preventDefault();
                      startHold();
                    }
                  }}
                  onKeyUp={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                      cancelHold();
                    }
                  }}
                  className="relative flex min-h-[52px] w-full select-none items-center justify-center overflow-hidden rounded-[14px] bg-red-600/15 px-5 py-3 text-[15px] font-semibold text-red-600 transition-transform active:scale-[0.99] disabled:opacity-60 dark:bg-red-500/20 dark:text-red-300"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 left-0 bg-red-600 transition-none dark:bg-red-500"
                    style={{width: `${holdProgress}%`}}
                  />
                  <span
                    className={`relative z-10 tabular-nums transition-colors ${
                      holdProgress > 45 ? 'text-white' : ''
                    }`}
                  >
                    {loading
                      ? 'Запуск...'
                      : isHolding
                        ? `Удерживайте ещё ${remainingSec} с`
                        : `${confirmLabel} (удерживать 2 с)`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void onConfirm()}
                  className={`min-h-[52px] w-full rounded-[14px] px-5 py-3 text-[15px] font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-60 ${
                    danger
                      ? 'bg-red-600 hover:bg-red-700 dark:bg-red-600 dark:hover:bg-red-500'
                      : 'bg-[#0D9488] hover:bg-[#0F766E] dark:bg-[#14B8A6] dark:text-[#071513] dark:hover:bg-[#2DD4BF]'
                  }`}
                >
                  {loading ? 'Запуск...' : confirmLabel}
                </button>
              )}

              <button
                type="button"
                disabled={loading}
                onClick={onClose}
                className="min-h-[48px] w-full rounded-[14px] bg-slate-100 px-5 py-3 text-[15px] font-medium text-slate-700 transition-colors hover:bg-slate-200 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
              >
                {cancelLabel}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
