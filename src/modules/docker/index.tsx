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
import {groupContainers} from './groups';

type DockerFilter = 'all' | 'running' | 'stopped';

function getContainerStatusMeta(status: ContainerStatus): {
  label: string;
  textClass: string;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Работает',
        textClass: 'text-mute',
      };
    case 'paused':
      return {
        label: 'На паузе',
        textClass: 'text-warn ',
      };
    case 'restarting':
      return {
        label: 'Перезапуск',
        textClass: 'text-warn ',
      };
    case 'created':
      return {
        label: 'Создан',
        textClass: 'text-warn ',
      };
    case 'dead':
      return {
        label: 'Авария',
        textClass: 'text-danger ',
      };
    case 'exited':
      return {
        label: 'Остановлен',
        textClass: 'text-mute ',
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
    <div className="surface-card flex h-full flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex items-center text-ink">
              <Box className="h-[18px] w-[18px]" />
            </div>
            <span className="text-base font-bold text-ink">
              Docker
            </span>
          </div>
          <span
            className={`text-xs font-medium ${
              hasDead
                ? 'text-danger '
                : attentionCount > 0
                  ? 'text-warn '
                  : 'text-mute'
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
            <p className="text-xs text-mute">Запущено</p>
            <p className="mt-0.5 text-[28px] font-bold leading-none tracking-tight text-ink tabular-nums">
              {running.length}
              <span className="ml-1 text-base font-medium text-faint">
                / {data.length}
              </span>
            </p>
          </div>
          <div className="text-right tabular-nums">
            <p className="text-xs text-mute">Ресурсы</p>
            <p className="mt-0.5 text-sm font-bold text-ink">
              {totalCpu !== null ? `${totalCpu.toFixed(1)}%` : '—'} ·{' '}
              {totalRamMb !== null ? `${(totalRamMb / 1024).toFixed(1)} ГБ` : '—'}
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-1.5 border-t border-rule pt-3 text-xs">
        {featured.map((c) => {
          const meta = getContainerStatusMeta(c.status);
          return (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="font-mono-data truncate text-[11px] text-ink">
                {c.name}
              </span>
              <span className={`shrink-0 font-medium ${meta.textClass}`}>
                {meta.label}
              </span>
            </div>
          );
        })}
        {isStale && updatedAt && (
          <p className="pt-1 text-[11px] text-warn">
            Данные из кэша ({formatTimeShort(updatedAt)})
          </p>
        )}
      </div>
    </div>
  );
};

function plural(n: number, one: string, few: string, many: string): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}

const DockerScreen: React.FC = () => {
  const {logAction, showToast, handleApiError} = useApp();
  const dockerQuery = useApiQuery('docker_list', api.docker.list);
  const [filter, setFilter] = useState<DockerFilter>('all');
  const [search, setSearch] = useState('');
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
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

  const query = search.trim().toLowerCase();
  const filtered = containers.filter((c) => {
    if (query && !c.name.toLowerCase().includes(query) && !c.image.toLowerCase().includes(query)) return false;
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

  const renderContainer = (c: DockerContainer) => {
            const isRunning = c.status === 'running';
    const isBusy = busyId === c.id;
    const statusMeta = getContainerStatusMeta(c.status);

    return (
      <li key={c.id} className="border-b border-rule pt-3 pb-1">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="font-mono-data min-w-0 truncate text-[15px] font-bold text-ink">
            {c.name}
          </h3>
          {/* Норму не подписываем: видно только то, что требует внимания. */}
          {!isRunning && (
            <span className={`shrink-0 text-sm font-bold ${statusMeta.textClass}`}>
              {statusMeta.label}
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-mute">
          {c.image} · {c.statusText}
        </p>
        <p className="mt-0.5 text-xs text-mute tabular-nums">
          процессор {c.cpuPercent !== null ? `${c.cpuPercent.toFixed(1)}%` : '—'} · память{' '}
          {c.memoryMb !== null ? `${c.memoryMb} МБ` : '—'}
        </p>

        <div className="flex flex-wrap items-center gap-x-5 text-sm">
          {api.docker.canControl &&
            (isRunning ? (
              <>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleRestart(c)}
                  className="link-action min-h-[44px] disabled:opacity-50"
                >
                  {isBusy ? 'Перезапускаю…' : 'Перезапустить'}
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setStopTarget(c)}
                  className="link-action min-h-[44px] !text-danger disabled:opacity-50"
                >
                  Остановить
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleStart(c)}
                className="my-1.5 min-h-[40px] bg-accent px-4 text-sm text-on-accent disabled:opacity-50"
              >
                {isBusy ? 'Запускаю…' : 'Запустить'}
              </button>
            ))}
          <button
            type="button"
            onClick={() => void openLogs(c)}
            className="link-action min-h-[44px]"
          >
            Журнал
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap gap-x-1 gap-y-1">
        {(
          [
            {key: 'all', label: `Все ${containers.length}`},
            {key: 'running', label: `Работают ${runningCount}`},
            {key: 'stopped', label: `Остальные ${otherCount}`},
          ] as const
        ).map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key)}
              aria-pressed={active}
              className={`min-h-[40px] px-3 text-sm whitespace-nowrap ${
                active ? 'bg-accent font-bold text-on-accent' : 'link-action'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <input
        type="search"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Найти по названию или образу"
        aria-label="Найти контейнер"
        className="min-h-[44px] w-full max-w-md rounded-ui px-3 text-base"
      />

      {filtered.length === 0 ? (
        <EmptyState
          title="Таких контейнеров нет"
          description={query ? `По запросу «${search.trim()}» ничего не нашлось.` : 'Все контейнеры сейчас в другом состоянии.'}
          action={
            <button
              type="button"
              onClick={() => {
                setFilter('all');
                setSearch('');
              }}
              className="min-h-[44px] rounded-ui bg-accent px-4 text-sm font-medium text-on-accent"
            >
              Показать все
            </button>
          }
        />
      ) : (
        <ul className="grid grid-cols-1 gap-x-10 border-t border-ink lg:grid-cols-2">
          {groupContainers(filtered, search.trim() !== '').map((item) => {
            if (item.kind === 'single') return renderContainer(item.container);
            const down = item.containers.filter((c) => c.status !== 'running').length;
            // Группа, где что-то не работает, раскрыта сама; нажатие меняет это на обратное.
            const open = down > 0 !== openGroups.has(item.name);
            return (
              <li key={`group-${item.name}`} className="border-b border-rule lg:col-span-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() =>
                    setOpenGroups((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(item.name)) next.add(item.name);
                      return next;
                    })
                  }
                  className="flex min-h-[48px] w-full items-baseline justify-between gap-3 py-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="font-mono-data text-[15px] font-bold text-ink">{item.name}</span>{' '}
                    <span className="text-sm text-mute">
                      — {item.containers.length} {plural(item.containers.length, 'контейнер', 'контейнера', 'контейнеров')}
                      {down === 0 ? ', работают все' : ''}
                    </span>
                    {down > 0 && <b className="text-sm text-danger">, не работают: {down}</b>}
                  </span>
                  <span className="link-action shrink-0 text-sm">{open ? 'Свернуть' : 'Показать'}</span>
                </button>
                {open && (
                  <ul className="grid grid-cols-1 gap-x-10 border-t border-rule pl-4 lg:grid-cols-2">
                    {item.containers.map(renderContainer)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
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
            className="animate-backdrop fixed inset-0 bg-black/45"
            onClick={() => setLogsContainer(null)}
          />
          <div className="animate-sheet-up sheet relative z-10 flex max-h-[80dvh] w-full max-w-xl flex-col pb-safe">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-mono-data truncate section-title text-ink">
                  {logsContainer.name}
                </h3>
                <p className="text-xs text-mute">
                  Последние строки журнала
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void openLogs(logsContainer)}
                  aria-label="Обновить журнал"
                  className="flex h-11 w-11 items-center justify-center rounded-ui text-mute hover:bg-wash"
                >
                  <RefreshCw className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setLogsContainer(null)}
                  aria-label="Закрыть"
                  className="flex h-11 w-11 items-center justify-center rounded-ui text-mute hover:bg-wash"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="mt-4 flex-1 overflow-y-auto bg-wash p-3 text-xs leading-relaxed text-ink">
              {logsLoading ? (
                <div className="space-y-2">
                  <SkeletonBlock className="h-4 w-4/5" />
                  <SkeletonBlock className="h-4 w-full" />
                  <SkeletonBlock className="h-4 w-3/4" />
                </div>
              ) : logsError ? (
                <div className="flex flex-col items-center justify-center py-6 text-center">
                  <p className="text-danger">{logsError}</p>
                  <button
                    type="button"
                    onClick={() => void openLogs(logsContainer)}
                    className="link-action mt-2 min-h-[44px] text-sm"
                  >
                    Повторить
                  </button>
                </div>
              ) : logsLines && logsLines.length > 0 ? (
                <pre className="font-mono-data whitespace-pre-wrap break-words">
                  {logsLines.join('\n')}
                </pre>
              ) : (
                <p className="py-4 text-center text-faint">Журнал пуст</p>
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
