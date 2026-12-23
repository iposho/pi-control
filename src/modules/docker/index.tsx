import React, {useState} from 'react';
import {Box, Play, RefreshCw, RotateCw, Square, Terminal, X} from 'lucide-react';
import {
  api,
  ApiError,
  formatTimeShort,
  type ContainerStatus,
  type DockerContainer,
} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {
  EmptyState,
  ErrorState,
  ScreenSkeleton,
  SkeletonBlock,
  WidgetSkeleton,
} from '../../components/States';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';

type DockerFilter = 'all' | 'running' | 'stopped';

function getContainerStatusMeta(status: ContainerStatus): {
  label: string;
  textClass: string;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Работает',
        textClass: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'paused':
      return {
        label: 'На паузе',
        textClass: 'text-amber-600 dark:text-amber-400',
      };
    case 'restarting':
      return {
        label: 'Перезапуск',
        textClass: 'text-amber-600 dark:text-amber-400',
      };
    case 'created':
      return {
        label: 'Создан',
        textClass: 'text-amber-600 dark:text-amber-400',
      };
    case 'dead':
      return {
        label: 'Авария',
        textClass: 'text-red-600 dark:text-red-400',
      };
    case 'exited':
      return {
        label: 'Остановлен',
        textClass: 'text-slate-500 dark:text-slate-400',
      };
  }
}

const DockerWidget: React.FC = () => {
  const {data, loading, error, isStale, updatedAt, refetch} = useApiQuery(
    'docker_list',
    api.docker.list
  );

  if (loading) return <WidgetSkeleton />;
  if (error || !data) {
    return (
      <ErrorState
        compact
        message={error ?? 'Docker-демон недоступен'}
        onRetry={() => void refetch()}
      />
    );
  }

  const running = data.filter((c) => c.status === 'running');
  const attentionCount = data.filter(
    (c) =>
      c.status === 'paused' ||
      c.status === 'restarting' ||
      c.status === 'created' ||
      c.status === 'dead'
  ).length;
  const hasDead = data.some((c) => c.status === 'dead');

  const cpuValues = running
    .map((c) => c.cpuPercent)
    .filter((v): v is number => v !== null);
  const memValues = running
    .map((c) => c.memoryMb)
    .filter((v): v is number => v !== null);

  const totalCpu =
    cpuValues.length > 0 ? cpuValues.reduce((sum, v) => sum + v, 0) : null;
  const totalRamMb =
    memValues.length > 0 ? memValues.reduce((sum, v) => sum + v, 0) : null;

  // Показываем приоритетные и неактивные контейнеры в компактном списке, чтобы карточка заполнялась равномерно
  const featured = [
    ...data.filter((c) => c.status !== 'running'),
    ...data.filter((c) => c.status === 'running'),
  ].slice(0, 3);

  return (
    <div className="surface-card animate-card-enter flex h-full flex-col justify-between gap-4 rounded-[22px] p-5 transition-transform active:scale-[0.99]">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[12px] bg-[#0D9488]/10 text-[#0D9488] dark:bg-[#14B8A6]/12 dark:text-[#2DD4BF]">
              <Box className="h-[18px] w-[18px]" />
            </div>
            <span className="text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
              Docker
            </span>
          </div>
          <span
            className={`text-xs font-medium ${
              hasDead
                ? 'text-red-600 dark:text-red-400'
                : attentionCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {hasDead
              ? 'Есть сбой'
              : attentionCount > 0
                ? `Внимание: ${attentionCount}`
                : 'Норма'}
          </span>
        </div>

        <div className="mt-4 flex items-baseline justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Запущено</p>
            <p className="mt-0.5 text-[28px] font-semibold leading-none tracking-tight text-slate-900 tabular-nums dark:text-[#EEF2F6]">
              {running.length}
              <span className="ml-1 text-base font-medium text-slate-400">
                / {data.length}
              </span>
            </p>
          </div>
          <div className="text-right tabular-nums">
            <p className="text-xs text-slate-500 dark:text-slate-400">Ресурсы</p>
            <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-[#EEF2F6]">
              {totalCpu !== null ? `${totalCpu.toFixed(1)}%` : '—'} ·{' '}
              {totalRamMb !== null ? `${(totalRamMb / 1024).toFixed(1)} ГБ` : '—'}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-slate-100 pt-3 text-xs dark:border-white/[0.06]">
        {featured.map((c) => {
          const meta = getContainerStatusMeta(c.status);
          return (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="font-mono-data truncate text-[11px] text-slate-700 dark:text-slate-300">
                {c.name}
              </span>
              <span className={`shrink-0 font-medium ${meta.textClass}`}>
                {meta.label}
              </span>
            </div>
          );
        })}
        {isStale && updatedAt && (
          <p className="pt-1 text-[11px] text-amber-600 dark:text-amber-400">
            Данные из кэша ({formatTimeShort(updatedAt)})
          </p>
        )}
      </div>
    </div>
  );
};

const DockerScreen: React.FC = () => {
  const {logAction, showToast, handleApiError} = useApp();
  const dockerQuery = useApiQuery('docker_list', api.docker.list);
  const [filter, setFilter] = useState<DockerFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [stopTarget, setStopTarget] = useState<DockerContainer | null>(null);
  const [stopping, setStopping] = useState(false);

  const [logsContainer, setLogsContainer] = useState<DockerContainer | null>(null);
  const [logsLines, setLogsLines] = useState<string[] | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  if (dockerQuery.loading) return <ScreenSkeleton />;
  if (dockerQuery.error || !dockerQuery.data) {
    return (
      <ErrorState
        message={dockerQuery.error ?? 'Не удалось получить список контейнеров'}
        onRetry={() => void dockerQuery.refetch()}
      />
    );
  }

  const containers = dockerQuery.data;
  const runningCount = containers.filter((c) => c.status === 'running').length;
  const otherCount = containers.length - runningCount;

  const filtered = containers.filter((c) => {
    if (filter === 'running') return c.status === 'running';
    if (filter === 'stopped') return c.status !== 'running';
    return true;
  });

  const handleStart = async (container: DockerContainer) => {
    setBusyId(container.id);
    try {
      const res = await api.docker.start(container.id);
      logAction({
        action: `Запуск контейнера ${container.name}`,
        module: 'Docker',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: res.message,
        variant: 'success',
      });
      await dockerQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: `Запуск контейнера ${container.name}`,
        module: 'Docker',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: `Не удалось запустить ${container.name}`,
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRestart = async (container: DockerContainer) => {
    setBusyId(container.id);
    try {
      const res = await api.docker.restart(container.id);
      logAction({
        action: `Перезапуск контейнера ${container.name}`,
        module: 'Docker',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: res.message,
        variant: 'success',
      });
      await dockerQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: `Перезапуск контейнера ${container.name}`,
        module: 'Docker',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: `Ошибка перезапуска ${container.name}`,
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmStop = async () => {
    if (!stopTarget) return;
    setStopping(true);
    try {
      const res = await api.docker.stop(stopTarget.id);
      logAction({
        action: `Остановка контейнера ${stopTarget.name}`,
        module: 'Docker',
        status: 'success',
        result: res.message,
      });
      showToast({
        title: res.message,
        variant: 'info',
      });
      setStopTarget(null);
      await dockerQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: `Остановка контейнера ${stopTarget.name}`,
        module: 'Docker',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: `Не удалось остановить ${stopTarget.name}`,
          description: msg,
          variant: 'error',
        });
      }
    } finally {
      setStopping(false);
    }
  };

  const openLogs = async (container: DockerContainer) => {
    setLogsContainer(container);
    setLogsLines(null);
    setLogsError(null);
    setLogsLoading(true);
    try {
      const lines = await api.docker.logs(container.id);
      setLogsLines(lines);
    } catch (err) {
      setLogsError(handleApiError(err));
    } finally {
      setLogsLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="surface-card grid grid-cols-3 gap-1.5 rounded-[18px] p-1.5">
        {(
          [
            {key: 'all', label: `Все (${containers.length})`},
            {key: 'running', label: `Работают (${runningCount})`},
            {key: 'stopped', label: `Прочие (${otherCount})`},
          ] as const
        ).map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              className={`min-h-[44px] truncate rounded-[13px] px-2.5 text-xs font-medium tabular-nums transition-colors whitespace-nowrap sm:text-sm ${
                active
                  ? 'bg-[#0D9488] text-white dark:bg-[#14B8A6] dark:text-[#071513]'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-white/[0.06] dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="Контейнеры не найдены"
          description="По выбранному фильтру нет контейнеров."
          action={
            <button
              type="button"
              onClick={() => setFilter('all')}
              className="min-h-[44px] rounded-[12px] bg-[#0D9488] px-4 text-sm font-medium text-white dark:bg-[#14B8A6] dark:text-[#071513]"
            >
              Показать все
            </button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {filtered.map((c) => {
            const isRunning = c.status === 'running';
            const isBusy = busyId === c.id;
            const statusMeta = getContainerStatusMeta(c.status);

            return (
              <div
                key={c.id}
                className="surface-card animate-card-enter flex flex-col justify-between rounded-[22px] p-4 sm:p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-mono-data truncate text-[15px] font-semibold text-slate-900 dark:text-[#EEF2F6]">
                        {c.name}
                      </h3>
                      <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {c.image}
                      </p>
                    </div>
                    <span className={`shrink-0 text-xs font-medium ${statusMeta.textClass}`}>
                      {statusMeta.label}
                    </span>
                  </div>

                  <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                    <span className="font-mono-data text-[11px]">{c.statusText}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      CPU {c.cpuPercent !== null ? `${c.cpuPercent.toFixed(1)}%` : '—'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>ОЗУ {c.memoryMb !== null ? `${c.memoryMb} МБ` : '—'}</span>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {api.docker.canControl && (
                    isRunning ? (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRestart(c)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-slate-100 px-3 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-200/80 disabled:opacity-50 dark:bg-white/[0.06] dark:text-slate-100 dark:hover:bg-white/[0.1]"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        {isBusy ? 'Обновление...' : 'Перезапустить'}
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setStopTarget(c)}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-red-500/10 px-3 text-xs font-medium text-red-600 transition-colors hover:bg-red-500/15 disabled:opacity-50 dark:bg-red-500/12 dark:text-red-400 dark:hover:bg-red-500/20"
                      >
                        <Square className="h-3.5 w-3.5" />
                        Остановить
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleStart(c)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#0D9488] px-3 text-xs font-semibold text-white transition-transform active:scale-[0.98] disabled:opacity-50 dark:bg-[#14B8A6] dark:text-[#071513]"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {isBusy ? 'Запуск...' : 'Запустить'}
                    </button>
                  )
                  )}

                  <button
                    type="button"
                    onClick={() => void openLogs(c)}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-[12px] bg-slate-100 px-3.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-200/80 dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.1]"
                  >
                    <Terminal className="h-3.5 w-3.5" />
                    Логи
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmAction
        open={Boolean(stopTarget)}
        title={`Остановить ${stopTarget?.name ?? 'контейнер'}?`}
        description={`Связанные сервисы и автоматизации, использующие ${stopTarget?.name ?? 'этот контейнер'} (${stopTarget?.ports ?? ''}), перестанут отвечать до повторного запуска.`}
        confirmLabel="Остановить контейнер"
        danger
        loading={stopping}
        onConfirm={handleConfirmStop}
        onClose={() => setStopTarget(null)}
      />

      {logsContainer && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center"
          role="dialog"
          aria-modal="true"
        >
          <div
            className="animate-backdrop fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setLogsContainer(null)}
          />
          <div className="animate-sheet-up surface-card relative z-10 flex max-h-[80dvh] w-full max-w-xl flex-col rounded-t-[24px] p-5 pb-safe sm:rounded-[24px]">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 sm:hidden" />
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-mono-data truncate text-base font-semibold text-slate-900 dark:text-[#EEF2F6]">
                  Логи · {logsContainer.name}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Последние строки вывода контейнера
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void openLogs(logsContainer)}
                  aria-label="Обновить логи"
                  className="flex h-11 w-11 items-center justify-center rounded-[12px] text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.06]"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setLogsContainer(null)}
                  aria-label="Закрыть"
                  className="flex h-11 w-11 items-center justify-center rounded-[12px] text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.06]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="mt-4 flex-1 overflow-y-auto rounded-[16px] bg-slate-950 p-4 text-xs leading-relaxed text-slate-200">
              {logsLoading ? (
                <div className="space-y-2">
                  <SkeletonBlock className="h-4 w-4/5 bg-white/10" />
                  <SkeletonBlock className="h-4 w-full bg-white/10" />
                  <SkeletonBlock className="h-4 w-3/4 bg-white/10" />
                </div>
              ) : logsError ? (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <p className="text-red-400">{logsError}</p>
                  <button
                    type="button"
                    onClick={() => void openLogs(logsContainer)}
                    className="mt-3 min-h-[44px] rounded-[12px] bg-white/10 px-4 text-xs font-medium text-white"
                  >
                    Повторить
                  </button>
                </div>
              ) : logsLines && logsLines.length > 0 ? (
                <pre className="font-mono-data whitespace-pre-wrap break-words">
                  {logsLines.join('\n')}
                </pre>
              ) : (
                <p className="py-4 text-center text-slate-400">Логи пока пусты</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export const dockerModule: AppModule = {
  id: 'docker',
  title: 'Docker',
  icon: Box,
  Widget: DockerWidget,
  Screen: DockerScreen,
};
