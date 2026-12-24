import React, {useCallback, useEffect, useRef, useState} from 'react';
import {X} from 'lucide-react';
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
        className="animate-backdrop fixed inset-0 bg-black/45"
        onClick={() => canClose && onClose()}
      />

      <div className="animate-sheet-up sheet relative z-10 w-full max-w-md">
        
        {job ? (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="min-w-0">
                  <h2
                    id="confirm-action-title"
                    className="section-title text-ink"
                  >
                    {title}
                  </h2>
                  <p
                    className={`mt-1 text-sm font-bold ${
                      job.status === 'done'
                        ? 'text-ok '
                        : job.status === 'failed'
                          ? 'text-danger '
                          : 'text-mute'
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
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-mute transition-colors hover:bg-wash hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-5">
              <div className="h-2 w-full overflow-hidden bg-wash">
                <div
                  className={`h-full transition-all duration-500 ${
                    job.status === 'done'
                      ? 'bg-ok'
                      : job.status === 'failed'
                        ? 'bg-danger'
                        : 'bg-ink'
                  }`}
                  style={{width: `${jobProgressPct}%`}}
                />
              </div>
              <p className="mt-3 text-base text-ink">
                {job.message}
              </p>
              <p className="mt-1.5 font-mono-data text-[11px] text-faint">
                Задача {job.id}
              </p>
            </div>

            <div className="mt-6 pb-5">
              <button
                type="button"
                onClick={onClose}
                className={`min-h-[48px] w-full rounded-ui px-5 py-3 text-[15px] font-medium transition-colors ${
                  jobInProgress
                    ? 'bg-wash text-ink hover:bg-wash-2  '
                    : 'bg-accent font-bold text-on-accent  '
                }`}
              >
                {jobInProgress ? 'Свернуть, пусть работает' : 'Готово'}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2
                  id="confirm-action-title"
                  className="section-title text-ink"
                >
                  {title}
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                aria-label="Закрыть"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-ui text-mute transition-colors hover:bg-wash hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="mt-3 text-base text-ink">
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
                  className="btn relative flex min-h-[52px] w-full select-none items-center justify-center overflow-hidden bg-paper px-5 py-3 text-base font-bold text-danger disabled:opacity-60"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 left-0 bg-danger transition-none"
                    style={{width: `${holdProgress}%`}}
                  />
                  <span
                    className={`relative z-10 tabular-nums transition-colors ${
                      holdProgress > 45 ? 'text-white dark:text-black' : ''
                    }`}
                  >
                    {loading
                      ? 'Запускаю…'
                      : isHolding
                        ? `Удерживайте ещё ${remainingSec} с`
                        : `${confirmLabel}: удерживайте 2 с`}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void onConfirm()}
                  className={`min-h-[52px] w-full px-5 py-3 text-base font-bold disabled:opacity-60 ${
                    danger ? 'bg-danger' : 'bg-accent text-on-accent'
                  }`}
                >
                  {loading ? 'Запускаю…' : confirmLabel}
                </button>
              )}

              <button
                type="button"
                disabled={loading}
                onClick={onClose}
                className="link-action min-h-[48px] w-full text-base"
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
