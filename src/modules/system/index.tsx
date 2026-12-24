import React, {useEffect, useRef, useState} from 'react';
import {
  Cpu,
  Download,
  HardDrive,
  Power,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  api,
  ApiError,
  formatDateTime,
  formatTimeShort,
  formatUptime,
  type JobInfo,
  type SystemHistoryRange,
} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {
  ErrorState,
  ScreenSkeleton,
  SkeletonBlock,
  WidgetSkeleton,
} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {formatBytes, formatWhen} from '../../utils/format';
import type {AppModule} from '../../types/module';
import {chartColors} from '../../utils/chart';

const HISTORY_RANGES: [SystemHistoryRange, string][] = [
  ['hour', 'за час'],
  ['day', 'за сутки'],
  ['week', 'за неделю'],
];

type PendingSystemAction = 'reboot' | 'update' | 'clean' | 'cleanDocker' | 'cleanDeep' | 'benchmark' | 'backup' | null;

function getMetricLevel(value: number, warn: number, danger: number) {
  if (value >= danger) {
    return {
      text: 'text-danger ',
      bar: 'bg-danger',
      label: 'Высокая',
    };
  }
  if (value >= warn) {
    return {
      text: 'text-warn ',
      bar: 'bg-warn',
      label: 'Повышена',
    };
  }
  return {
    text: 'text-mute',
    bar: 'bg-ink',
    label: 'Норма',
  };
}

// Опрос идёт раз в 2 секунды: 150 неудач подряд — это 5 минут без связи.
const MAX_POLL_FAILURES = 150;

const SystemWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'system_status',
    api.system.getStatus
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Нет данных о системе'}
        onRetry={() => void refetch()}
      />
    );
  }

  const cpuState =
    data.cpuLoad !== null ? getMetricLevel(data.cpuLoad, 70, 85) : null;
  const tempState =
    data.cpuTemp !== null ? getMetricLevel(data.cpuTemp, 65, 75) : null;
  const headerStatus = tempState ?? cpuState;

  return (
    <div className="surface-card flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center text-ink">
              <Cpu className="h-[18px] w-[18px]" />
            </div>
            <span className="text-base font-bold text-ink">
              Система
            </span>
          </div>
          {headerStatus && (
            <span className={`text-xs font-medium ${headerStatus.text}`}>
              {headerStatus.label}
            </span>
          )}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-mute">Процессор</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {data.cpuLoad !== null ? (
                <>
                  {data.cpuLoad}
                  <span className="ml-0.5 text-base font-medium text-faint">%</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
            {data.cpuLoad !== null && cpuState && (
              <div className="mt-2 h-1.5 w-full overflow-hidden bg-wash">
                <div
                  className={`h-full transition-all duration-300 ${cpuState.bar}`}
                  style={{width: `${Math.min(100, Math.max(0, data.cpuLoad))}%`}}
                />
              </div>
            )}
          </div>

          <div>
            <p className="text-xs text-mute">Температура</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {data.cpuTemp !== null ? (
                <>
                  {data.cpuTemp.toFixed(1)}
                  <span className="ml-0.5 text-base font-medium text-faint">°C</span>
                </>
              ) : (
                <span className="text-faint">—</span>
              )}
            </p>
            {data.cpuTemp !== null && tempState && (
              <div className="mt-2 h-1.5 w-full overflow-hidden bg-wash">
                <div
                  className={`h-full transition-all duration-300 ${tempState.bar}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, Math.round((data.cpuTemp / 85) * 100)))}%`,
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-rule pt-3 text-xs text-mute tabular-nums">
        <span>ОЗУ {data.memoryPercent !== null ? `${data.memoryPercent}%` : '—'}</span>
        <span aria-hidden="true">·</span>
        <span>Диск {data.diskPercent !== null ? `${data.diskPercent}%` : '—'}</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono-data">{data.ipAddress}</span>
        {isStale && updatedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span className="text-warn">
              кэш {formatTimeShort(updatedAt)}
            </span>
          </>
        )}
      </div>
    </div>
  );
};

const SystemScreen: React.FC = () => {
  const {resolvedTheme, logAction, updateActionLog, showToast, handleApiError} = useApp();
  const statusQuery = useApiQuery('system_status', api.system.getStatus);
  const [historyRange, setHistoryRange] = useState<SystemHistoryRange>('hour');
  const historyQuery = useApiQuery(`system_history_${historyRange}`, () => api.system.getHistory(historyRange));
  const disksQuery = useApiQuery('system_disks', api.system.getDisks);
  const networkQuery = useApiQuery('system_network', api.system.getNetwork);
  const benchQuery = useApiQuery('system_benchmarks', api.system.getBenchmarks);
  const backupsQuery = useApiQuery('backups', api.backups.get);
  const inventoryQuery = useApiQuery('system_inventory', api.system.getInventory, {
    autoRefresh: false,
  });

  const [pendingAction, setPendingAction] = useState<PendingSystemAction>(null);
  const [startingJob, setStartingJob] = useState(false);
  const [activeJob, setActiveJob] = useState<JobInfo | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const pollFailuresRef = useRef(0);
  const mountedRef = useRef(true);

  const [jobTitle, setJobTitle] = useState<string | null>(null);
  const [resumeJob, setResumeJob] = useState<Awaited<ReturnType<typeof api.jobs.getActive>>>(null);
  const resumedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    // Задача на сервере не зависит от страницы: при возвращении экран находит её и снова показывает ход.
    api.jobs
      .getActive()
      .then((job) => mountedRef.current && job && setResumeJob(job))
      .catch(() => {});
    return () => {
      mountedRef.current = false;
      if (pollTimerRef.current !== null) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  if (statusQuery.loading) return <ScreenSkeleton />;
  if (statusQuery.error || !statusQuery.data) {
    return (
      <ErrorState
        message={statusQuery.error ?? 'Не удалось загрузить показатели системы'}
        onRetry={() => {
          void statusQuery.refetch();
          void historyQuery.refetch();
        }}
      />
    );
  }

  const s = statusQuery.data;
  const cpuState = s.cpuLoad !== null ? getMetricLevel(s.cpuLoad, 70, 85) : null;
  const tempState = s.cpuTemp !== null ? getMetricLevel(s.cpuTemp, 65, 75) : null;
  const memState = s.memoryPercent !== null ? getMetricLevel(s.memoryPercent, 75, 90) : null;
  const diskState = s.diskPercent !== null ? getMetricLevel(s.diskPercent, 80, 92) : null;

  const isDark = resolvedTheme === 'dark';
  const chart = chartColors(isDark);
  const gridColor = chart.grid;
  const axisColor = chart.axis;

  const history = historyQuery.data ?? [];
  const hasCpuSeries = history.some((p) => p.cpu !== null);
  const hasTempSeries = history.some((p) => p.temp !== null);
  const hasChartData = history.length > 0 && (hasCpuSeries || hasTempSeries);

  const confirmConfig: Record<
    Exclude<PendingSystemAction, null>,
    {
      title: string;
      description: string;
      confirmLabel: string;
      danger: boolean;
      requireHold: boolean;
      logTitle: string;
      run: () => Promise<{jobId: string}>;
    }
  > = {
    reboot: {
      title: 'Перезагрузить Raspberry Pi?',
      description:
        'Сервер и все запущенные Docker-контейнеры станут недоступны примерно на 1–2 минуты. Несохранённые сессии будут прерваны.',
      confirmLabel: 'Перезагрузить',
      danger: true,
      requireHold: true,
      logTitle: 'Перезагрузка сервера',
      run: api.system.reboot,
    },
    update: {
      title: 'Обновить пакеты системы?',
      description:
        'Будет выполнено обновление пакетов Raspberry Pi OS (apt upgrade). Во время установки возможна повышенная нагрузка на CPU и диск.',
      confirmLabel: 'Обновить систему',
      danger: false,
      requireHold: false,
      logTitle: 'Обновление системы',
      run: api.system.update,
    },
    clean: {
      title: 'Быстрая очистка?',
      description:
        'Удалит кэш пакетов apt и системные журналы старше 14 дней. Безопасно: всё это система создаёт заново сама.',
      confirmLabel: 'Очистить',
      danger: false,
      requireHold: false,
      logTitle: 'Быстрая очистка диска',
      run: () => api.system.cleanDisk('quick'),
    },
    cleanDocker: {
      title: 'Очистить Docker?',
      description:
        'Удалит слои образов без имени и кэш сборки. Контейнеры, их образы и тома с данными не пострадают; следующая сборка образов пройдёт дольше.',
      confirmLabel: 'Очистить Docker',
      danger: false,
      requireHold: false,
      logTitle: 'Очистка Docker',
      run: () => api.system.cleanDisk('docker'),
    },
    benchmark: {
      title: 'Запустить замер производительности?',
      description:
        'Около минуты сервер будет под нагрузкой: процессор, память, запись и чтение 64 МБ на диск, загрузка 10 МБ из интернета. Другие задачи в это время не запускаются.',
      confirmLabel: 'Запустить замер',
      danger: false,
      requireHold: false,
      logTitle: 'Замер производительности',
      run: api.system.runBenchmark,
    },
    backup: {
      title: 'Сделать резервную копию сейчас?',
      description:
        'Запустится тот же скрипт, что и каждое утро: архив домашней папки, базы и томов Docker, затем отправка в облако. Займёт 15–20 минут; n8n на время копирования своего тома останавливается. Другие задачи в это время не запускаются.',
      confirmLabel: 'Сделать копию',
      danger: false,
      requireHold: false,
      logTitle: 'Резервное копирование',
      run: api.backups.run,
    },
    cleanDeep: {
      title: 'Глубокая очистка?',
      description:
        'Кроме быстрой очистки и кэша Docker удалит ненужные пакеты, журналы старше 7 дней и все образы Docker, которыми не пользуется ни один контейнер, — их придётся скачивать заново. Тома и личные файлы не пострадают.',
      confirmLabel: 'Очистить всё лишнее',
      danger: true,
      requireHold: true,
      logTitle: 'Глубокая очистка диска',
      run: () => api.system.cleanDisk('deep'),
    },
  };

  const openActionSheet = (action: Exclude<PendingSystemAction, null>) => {
    setPendingAction(action);
    setActiveJob(null);
    setSheetOpen(true);
  };

  const startPollingJob = (jobId: string, logId: string, logTitle: string) => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
    }

    const pollOnce = async () => {
      try {
        const info = await api.jobs.get(jobId);
        pollFailuresRef.current = 0;
        if (mountedRef.current) {
          setActiveJob(info);
        }

        if (info.status === 'done') {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          updateActionLog(logId, {status: 'success', result: info.message});
          showToast({
            title: logTitle,
            description: info.message,
            variant: 'success',
          });
          if (mountedRef.current) {
            void statusQuery.refetch();
            void historyQuery.refetch();
          }
        } else if (info.status === 'failed') {
          if (pollTimerRef.current !== null) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          updateActionLog(logId, {status: 'error', result: info.message});
          showToast({
            title: `${logTitle}: ошибка`,
            description: info.message,
            variant: 'error',
          });
        } else {
          updateActionLog(logId, {status: 'running', result: info.message});
        }
      } catch (err) {
        // Во время перезагрузки и обновления сервер какое-то время не отвечает:
        // сбой сети или сервера — не провал задачи, опрос продолжается.
        const transient =
          err instanceof ApiError &&
          (err.code === 'OFFLINE' || err.code === 'NETWORK' || err.code === 'SERVER');
        pollFailuresRef.current = transient ? pollFailuresRef.current + 1 : MAX_POLL_FAILURES;
        if (pollFailuresRef.current < MAX_POLL_FAILURES) {
          if (mountedRef.current) {
            setActiveJob((prev) =>
              prev ? {...prev, message: 'Сервер не отвечает, жду восстановления связи...'} : prev
            );
          }
          return;
        }
        if (pollTimerRef.current !== null) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        const msg = transient
          ? 'Сервер не отвечает слишком долго. Итог задачи неизвестен.'
          : handleApiError(err);
        updateActionLog(logId, {status: 'error', result: msg});
        if (mountedRef.current) {
          setActiveJob((prev) =>
            prev
              ? {...prev, status: 'failed', message: msg, finishedAt: new Date().toISOString()}
              : null
          );
        }
        if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
          showToast({
            title: 'Ошибка проверки статуса задачи',
            description: msg,
            variant: 'error',
          });
        }
      }
    };

    pollFailuresRef.current = 0;
    void pollOnce();
    pollTimerRef.current = window.setInterval(() => {
      void pollOnce();
    }, 2000);
  };

  if (resumeJob && !resumedRef.current && pollTimerRef.current === null) {
    resumedRef.current = true;
    const title = {
      reboot: 'Перезагрузка',
      update: 'Обновление системы',
      clean: 'Очистка диска',
      benchmark: 'Замер производительности',
      backup: 'Резервное копирование',
    }[resumeJob.kind];
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      setPendingAction(resumeJob.kind);
      setJobTitle(title);
      setActiveJob(resumeJob);
      const logId = logAction({action: title, module: 'Система', status: 'running', result: resumeJob.message});
      startPollingJob(resumeJob.id, logId, title);
    }, 0);
  }

  const handleConfirm = async () => {
    if (!pendingAction) return;
    const cfg = confirmConfig[pendingAction];
    setStartingJob(true);
    try {
      const {jobId} = await cfg.run();
      const initialJob: JobInfo = {
        id: jobId,
        status: 'queued',
        message: 'Команда поставлена в очередь...',
        startedAt: new Date().toISOString(),
        finishedAt: null,
      };
      setActiveJob(initialJob);
      setJobTitle(cfg.logTitle);
      const logId = logAction({
        action: cfg.logTitle,
        module: 'Система',
        status: 'running',
        result: initialJob.message,
      });
      startPollingJob(jobId, logId, cfg.logTitle);
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: cfg.logTitle,
        module: 'Система',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: 'Не удалось запустить команду',
          description: msg,
          variant: 'error',
        });
      }
      setSheetOpen(false);
    } finally {
      setStartingJob(false);
    }
  };

  const activeConfig = pendingAction ? confirmConfig[pendingAction] : null;
  const diskFreeGb =
    s.diskTotalGb !== null && s.diskUsedGb !== null
      ? Math.max(0, s.diskTotalGb - s.diskUsedGb)
      : null;

  return (
    <div className="space-y-10">
      {activeJob && (activeJob.status === 'queued' || activeJob.status === 'running') && !sheetOpen && (
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className="surface-card flex min-h-[52px] w-full items-center gap-3 py-3 text-left"
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-ink" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-ink">
              Выполняется: {jobTitle ?? 'задача'}
            </span>
            <span className="block truncate text-xs text-mute">
              {activeJob.message}
            </span>
          </span>
          <span className="shrink-0 text-xs font-medium text-link">Показать</span>
        </button>
      )}
      {/* Основные метрики */}
      <div className="grid grid-cols-2 gap-x-6 gap-y-6 lg:grid-cols-4">
        <div className="surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-mute">Процессор</span>
            {cpuState && (
              <span className={`text-xs font-medium ${cpuState.text}`}>{cpuState.label}</span>
            )}
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight text-ink tabular-nums">
            {s.cpuLoad !== null ? (
              <>
                {s.cpuLoad}
                <span className="ml-0.5 text-base font-medium text-faint">%</span>
              </>
            ) : (
              <span className="text-faint">—</span>
            )}
          </p>
          {s.cpuLoad !== null && cpuState && (
            <div className="mt-3 h-1.5 w-full overflow-hidden bg-wash">
              <div
                className={`h-full transition-all duration-300 ${cpuState.bar}`}
                style={{width: `${Math.min(100, Math.max(0, s.cpuLoad))}%`}}
              />
            </div>
          )}
        </div>

        <div className="surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-mute">Температура</span>
            {tempState && (
              <span className={`text-xs font-medium ${tempState.text}`}>{tempState.label}</span>
            )}
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight text-ink tabular-nums">
            {s.cpuTemp !== null ? (
              <>
                {s.cpuTemp.toFixed(1)}
                <span className="ml-0.5 text-base font-medium text-faint">°C</span>
              </>
            ) : (
              <span className="text-faint">—</span>
            )}
          </p>
          {s.cpuTemp !== null && tempState && (
            <div className="mt-3 h-1.5 w-full overflow-hidden bg-wash">
              <div
                className={`h-full transition-all duration-300 ${tempState.bar}`}
                style={{
                  width: `${Math.min(100, Math.max(0, Math.round((s.cpuTemp / 85) * 100)))}%`,
                }}
              />
            </div>
          )}
        </div>

        <div className="surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-mute">Память</span>
            {s.memoryPercent !== null && memState && (
              <span className={`text-xs font-medium tabular-nums ${memState.text}`}>
                {s.memoryPercent}%
              </span>
            )}
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight text-ink tabular-nums">
            {s.memoryUsedGb !== null ? (
              <>
                {s.memoryUsedGb.toFixed(1)}
                {s.memoryTotalGb !== null && (
                  <span className="ml-1 text-sm font-medium text-faint">
                    / {s.memoryTotalGb} ГБ
                  </span>
                )}
              </>
            ) : (
              <span className="text-faint">—</span>
            )}
          </p>
          {s.memoryPercent !== null && memState && (
            <div className="mt-3 h-1.5 w-full overflow-hidden bg-wash">
              <div
                className={`h-full transition-all duration-300 ${memState.bar}`}
                style={{width: `${Math.min(100, Math.max(0, s.memoryPercent))}%`}}
              />
            </div>
          )}
        </div>

        <div className="surface-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-mute">Диск</span>
            {s.diskPercent !== null && diskState && (
              <span className={`text-xs font-medium tabular-nums ${diskState.text}`}>
                {s.diskPercent}%
              </span>
            )}
          </div>
          <p className="mt-2 text-3xl font-bold tracking-tight text-ink tabular-nums">
            {s.diskUsedGb !== null ? (
              <>
                {s.diskUsedGb.toFixed(1)}
                {s.diskTotalGb !== null && (
                  <span className="ml-1 text-sm font-medium text-faint">
                    / {s.diskTotalGb} ГБ
                  </span>
                )}
              </>
            ) : (
              <span className="text-faint">—</span>
            )}
          </p>
          {s.diskPercent !== null && diskState && (
            <div className="mt-3 h-1.5 w-full overflow-hidden bg-wash">
              <div
                className={`h-full transition-all duration-300 ${diskState.bar}`}
                style={{width: `${Math.min(100, Math.max(0, s.diskPercent))}%`}}
              />
            </div>
          )}
        </div>
      </div>

      {/* График CPU и температуры за последний час */}
      <div className="surface-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="section-title text-ink">Нагрузка и температура</h2>
            <div className="mt-2 flex gap-1" role="group" aria-label="За какое время">
              {HISTORY_RANGES.map(([range, label]) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={historyRange === range}
                  onClick={() => setHistoryRange(range)}
                  className={`min-h-[40px] px-2.5 text-sm ${historyRange === range ? 'bg-accent font-bold text-on-accent' : 'link-action'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {hasChartData && (
            <div className="flex items-center gap-4 text-xs text-mute">
              {hasCpuSeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-ink" />
                  процессор, %
                </span>
              )}
              {hasTempSeries && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-4 bg-faint" />
                  температура, °C
                </span>
              )}
            </div>
          )}
        </div>

        <div className="mt-4 h-52 w-full">
          {historyQuery.loading ? (
            <SkeletonBlock className="h-full w-full" />
          ) : historyQuery.error ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
              <p className="text-xs text-mute">
                {historyQuery.error}
              </p>
              <button
                type="button"
                onClick={() => void historyQuery.refetch()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-ui bg-wash px-3.5 text-xs font-medium text-ink"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Повторить
              </button>
            </div>
          ) : !hasChartData ? (
            <div className="surface-elevated flex h-full flex-col items-center justify-center rounded-ui px-4 text-center">
              <p className="text-sm font-medium text-ink">
                Пока нечего показать
              </p>
              <p className="mt-1 text-xs text-mute">
                За это время замеров ещё нет: сервер снимает показания раз в пять минут.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={history}
                margin={{top: 8, right: 6, left: -20, bottom: 0}}
              >
                <CartesianGrid stroke={gridColor} vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{fill: axisColor, fontSize: 12}}
                  axisLine={false}
                  tickLine={false}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{fill: axisColor, fontSize: 12}}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--paper)',
                    border: '1px solid var(--ink)',
                    borderRadius: 0,
                    fontSize: 13,
                    color: 'var(--ink)',
                  }}
                  formatter={(value: unknown, name: unknown) => {
                    if (value === null || value === undefined) return ['—', String(name)];
                    return [
                      name === 'cpu' ? `${value}%` : `${value} °C`,
                      name === 'cpu' ? 'CPU' : 'Температура',
                    ];
                  }}
                />
                {hasCpuSeries && (
                  <Area
                    type="monotone"
                    dataKey="cpu"
                    stroke={chart.ink}
                    strokeWidth={2}
                    fill="none"
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
                {hasTempSeries && (
                  <Area
                    type="monotone"
                    dataKey="temp"
                    stroke={chart.second}
                    strokeWidth={2}
                    fill="none"
                    connectNulls
                    isAnimationActive={false}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
        {/* Сведения о сервере */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Сервер</h2>

          <dl className="mt-4 divide-y divide-rule text-sm">
            {[
              {label: 'Работает без перезагрузки', value: formatUptime(s.uptimeSeconds), mono: true},
              {label: 'Адрес', value: s.ipAddress, mono: true},
              {label: 'Имя', value: s.hostname, mono: true},
              {label: 'Ядро', value: s.kernelVersion, mono: true},
              {label: 'Версия приложения', value: `v${s.appVersion}`, mono: true},
              {label: 'Приложение работает', value: formatUptime(s.appUptimeSeconds), mono: true},
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-4 py-3">
                <dt className="text-mute">{row.label}</dt>
                <dd
                  className={`truncate text-right font-medium text-ink  ${
                    row.mono ? 'font-mono-data text-[13px]' : ''
                  }`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Обслуживание и долгие команды */}
        <div className="surface-card flex flex-col justify-between">
          <div>
            <h2 className="section-title text-ink">
              Обслуживание
            </h2>
            <p className="mt-1 text-sm text-mute">
              Каждая команда сначала спросит подтверждение, а потом запишется в журнал.
            </p>
          </div>

          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={() => openActionSheet('update')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Download className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Обновить систему
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('clean')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Быстрая очистка
                </span>
              </span>
              {diskFreeGb !== null && (
                <span className="text-xs text-mute tabular-nums">
                  Свободно {diskFreeGb.toFixed(1)} ГБ
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('cleanDocker')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Очистить Docker
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('cleanDeep')}
              className="flex min-h-[52px] w-full items-center justify-between rounded-ui bg-wash px-4 py-3 text-left transition-colors hover:bg-wash-2"
            >
              <span className="flex items-center gap-3">
                <Trash2 className="h-[18px] w-[18px] text-ink" />
                <span className="text-sm font-medium text-ink">
                  Глубокая очистка
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => openActionSheet('reboot')}
              className="btn flex min-h-[52px] w-full items-center justify-between rounded-ui bg-paper px-4 py-3 text-left"
            >
              <span className="flex items-center gap-3">
                <Power className="h-[18px] w-[18px] text-danger" />
                <span className="text-sm font-bold text-danger">
                  Перезагрузить
                </span>
              </span>
              <span className="text-xs text-mute">нужно удержать 2 секунды</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-3">
        {/* Диски */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Диски</h2>
          <div className="mt-3 space-y-3">
            {(disksQuery.data?.volumes ?? []).map((volume) => (
              <div key={volume.mount}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate font-mono-data text-[13px] text-ink">
                    {volume.mount}
                  </span>
                  <span className="shrink-0 text-mute tabular-nums">
                    {volume.usedGb} из {volume.totalGb} ГБ
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden bg-wash-2">
                  <div
                    className={`h-full ${volume.percent >= 90 ? 'bg-danger' : volume.percent >= 75 ? 'bg-warn' : 'bg-ink'}`}
                    style={{width: `${volume.percent}%`}}
                  />
                </div>
              </div>
            ))}
          </div>
          {(disksQuery.data?.docker.length ?? 0) > 0 && (
            <dl className="mt-4 divide-y divide-rule text-sm">
              {disksQuery.data!.docker.map((item) => (
                <div key={item.title} className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-mute">Docker: {item.title.toLowerCase()}</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">
                    {item.size}
                    {item.reclaimable !== '0B' && (
                      <span className="ml-1.5 text-xs font-normal text-mute">
                        освободится {item.reclaimable}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>

        {/* Сеть */}
        <div className="surface-card">
          <h2 className="section-title text-ink">Сеть</h2>
          <dl className="mt-2 divide-y divide-rule text-sm">
            {(networkQuery.data?.interfaces ?? []).map((net) => (
              <div key={net.name} className="py-2.5">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="font-medium text-ink">
                    {net.name}
                    {net.isDefault && (
                      <span className="ml-1.5 text-xs font-normal text-mute">
                        основной
                      </span>
                    )}
                  </dt>
                  <dd className="font-mono-data text-[13px] text-ink">
                    {net.address}
                  </dd>
                </div>
                <p className="mt-0.5 text-xs text-mute tabular-nums">
                  {net.downKbs !== null && net.upKbs !== null
                    ? `↓ ${net.downKbs} КБ/с · ↑ ${net.upKbs} КБ/с · `
                    : ''}
                  всего ↓ {net.receivedGb ?? '—'} ГБ · ↑ {net.sentGb ?? '—'} ГБ
                  {net.wifiSignalDbm !== null ? ` · сигнал ${net.wifiSignalDbm} дБм` : ''}
                </p>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-mute">До роутера</dt>
              <dd className="text-right font-medium tabular-nums text-ink">
                {networkQuery.data?.gatewayPingMs != null ? `${networkQuery.data.gatewayPingMs} мс` : 'нет ответа'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-mute">До интернета</dt>
              <dd className="text-right font-medium tabular-nums text-ink">
                {networkQuery.data?.internetPingMs != null ? `${networkQuery.data.internetPingMs} мс` : 'нет ответа'}
              </dd>
            </div>
          </dl>
        </div>

        {/* Замер производительности */}
        <div className="surface-card flex flex-col">
          <h2 className="section-title text-ink">Производительность</h2>
          {benchQuery.data && benchQuery.data.length > 0 ? (
            <>
              <dl className="mt-2 divide-y divide-rule text-sm">
                {[
                  ['Процессор, одно ядро', `${benchQuery.data[0].cpuMbs} МБ/с`],
                  ['Память', `${benchQuery.data[0].memoryMbs} МБ/с`],
                  ['Диск, запись', benchQuery.data[0].diskWriteMbs !== null ? `${benchQuery.data[0].diskWriteMbs} МБ/с` : '—'],
                  ['Диск, чтение', benchQuery.data[0].diskReadMbs !== null ? `${benchQuery.data[0].diskReadMbs} МБ/с` : '—'],
                  ['Интернет, загрузка', benchQuery.data[0].downloadMbit !== null ? `${benchQuery.data[0].downloadMbit} Мбит/с` : '—'],
                  ['Задержка', benchQuery.data[0].pingMs !== null ? `${benchQuery.data[0].pingMs} мс` : '—'],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="text-mute">{label}</dt>
                    <dd className="text-right font-medium tabular-nums text-ink">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-mute">
                Замер от {formatDateTime(benchQuery.data[0].at)}
              </p>
            </>
          ) : (
            <p className="mt-2 text-sm text-mute">Замеров ещё не было.</p>
          )}
          <button
            type="button"
            onClick={() => openActionSheet('benchmark')}
            className="mt-4 min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2"
          >
            Запустить замер
          </button>
        </div>

        {/* Резервные копии */}
        {backupsQuery.data && (
          <div className="surface-card flex flex-col">
            <h2 className="section-title text-ink">Резервные копии</h2>
            {backupsQuery.data.local.length > 0 ? (
              <p className="mt-2 text-sm text-ink">
                Последняя — {formatWhen(backupsQuery.data.local[0].at)},{' '}
                {formatBytes(backupsQuery.data.local[0].sizeBytes)}
              </p>
            ) : (
              <p className="mt-2 text-sm text-mute">На сервере копий нет.</p>
            )}
            <dl className="mt-2 divide-y divide-rule text-sm">
              {(
                [
                  ['На сервере', `${backupsQuery.data.local.length} шт.`],
                  ['В облаке', backupsQuery.data.remote ? `${backupsQuery.data.remote.length} шт.` : 'нет данных'],
                  [
                    'Свежая в облаке',
                    backupsQuery.data.remote?.[0] ? formatWhen(backupsQuery.data.remote[0].at) : '—',
                  ],
                  [
                    'Свободно в облаке',
                    backupsQuery.data.quota
                      ? `${formatBytes(backupsQuery.data.quota.freeBytes)} из ${formatBytes(backupsQuery.data.quota.totalBytes)}`
                      : '—',
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="text-mute">{label}</dt>
                  <dd className="text-right font-medium tabular-nums text-ink">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-2 text-xs text-mute">
              Копия делается сама каждое утро. Восстановление из копии в приложении не предусмотрено.
            </p>
            {backupsQuery.data.canRun && (
              <button
                type="button"
                onClick={() => openActionSheet('backup')}
                className="mt-4 min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2"
              >
                Сделать копию сейчас
              </button>
            )}
          </div>
        )}
      </div>

      {/* Оборудование и программы */}
      {inventoryQuery.data && inventoryQuery.data.length > 0 && (
        <div className="surface-card">
          <h2 className="section-title text-ink">Оборудование и программы</h2>
          <div className="mt-2 grid grid-cols-1 gap-x-8 lg:grid-cols-3">
            {inventoryQuery.data.map((section) => (
              <div key={section.title} className="mt-3">
                <h3 className="text-sm font-bold text-ink">
                  {section.title}
                </h3>
                <dl className="mt-1 divide-y divide-rule text-sm">
                  {section.items.map((row, index) => (
                    <div
                      key={`${row.label}-${index}`}
                      className="flex items-baseline justify-between gap-4 py-2.5"
                    >
                      <dt className="shrink-0 text-mute">{row.label}</dt>
                      <dd className="text-right font-medium break-words text-ink">
                        {row.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeConfig && (
        <ConfirmAction
          open={sheetOpen}
          title={activeJob ? (jobTitle ?? activeConfig.logTitle) : activeConfig.title}
          description={activeConfig.description}
          confirmLabel={activeConfig.confirmLabel}
          danger={activeConfig.danger}
          requireHold={activeConfig.requireHold}
          loading={startingJob}
          job={activeJob}
          onConfirm={handleConfirm}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </div>
  );
};

export const systemModule: AppModule = {
  id: 'system',
  title: 'Система',
  icon: Cpu,
  Widget: SystemWidget,
  Screen: SystemScreen,
};
