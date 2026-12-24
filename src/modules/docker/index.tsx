import {UpdatesSection} from './Updates';
import React, {useEffect, useRef, useState} from 'react';
import {Box, RefreshCw, X} from 'lucide-react';
import {
  api,
  ApiError,
  formatTimeShort,
  type ContainerStatus,
  type DockerContainer,
  type DockerImage,
  type DockerLogLines,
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
import {formatBytes, formatWhen, num, plural, withUnit} from '../../utils/format';
import {groupContainers} from './groups';
import {imageLabel, STATE_WORDS, statusWords} from './status';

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
              {totalCpu !== null ? withUnit(totalCpu, '%', 1) : '—'} ·{' '}
              {totalRamMb !== null ? formatBytes(totalRamMb * 1024 * 1024) : '—'}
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

/**
 * Колонки таблицы. Имя забирает всё свободное место, цифры стоят в двух столбцах
 * постоянной ширины — поэтому они выровнены и у вложенных строк с отступом.
 */
const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)_4.5rem_4.75rem] items-baseline gap-x-3';

const formatCpu = (value: number | null) => (value !== null ? withUnit(value, '%', 1) : '—');
const formatMemory = (mb: number | null) => (mb !== null ? formatBytes(mb * 1024 * 1024) : '—');

/** Сумма по тем, у кого значение есть; если его нет ни у кого — null, а не ноль. */
function sumKnown(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length > 0 ? known.reduce((sum, v) => sum + v, 0) : null;
}

/** Одно предложение вместо счётчиков: подробности нужны, только когда что-то не работает. */
function summarySentence(total: number, running: number): string {
  const word = plural(total, 'контейнер', 'контейнера', 'контейнеров');
  if (running === total) return `${num(total)} ${word}, ${total === 1 ? 'работает' : 'работают все'}.`;
  if (running === 0) return `${num(total)} ${word}, не работает ни один.`;
  return `${running === 1 ? 'Работает' : 'Работают'} ${num(running)} из ${num(total)}.`;
}

/** Сколько секунд висит предложение вернуть остановленный контейнер. */
const UNDO_MS = 8000;

/**
 * Уведомление с отменой для раскладки «Текст». Висит над нижним меню (на широком экране
 * меню нет — стоит у края), пропадает само или по нажатию.
 */
const UndoNotice: React.FC<{name: string; onUndo: () => void; onClose: () => void}> = ({name, onUndo, onClose}) => {
  // Экран перерисовывается при каждом обновлении списка; таймер от этого заново не заводим.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => closeRef.current(), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div
      role="status"
      className="animate-toast fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom,0px)+4.5rem)] z-40 mx-auto flex max-w-md items-center gap-x-2 bg-accent pl-4 pr-1 text-sm text-on-accent lg:bottom-6"
    >
      <p className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 py-1">
        <span className="min-w-0 break-words">
          Контейнер <b>{name}</b> остановлен.
        </span>
        <button type="button" onClick={onUndo} className="link-action min-h-[44px] !text-on-accent">
          Запустить обратно
        </button>
      </p>
      <button
        type="button"
        onClick={onClose}
        aria-label="Скрыть уведомление"
        className="flex h-11 w-11 shrink-0 items-center justify-center text-on-accent"
      >
        <X className="h-5 w-5" />
      </button>
    </div>
  );
};

type BusyAction = 'start' | 'stop' | 'restart';

const LOG_LINE_CHOICES: DockerLogLines[] = [100, 500, 2000];

/** Имя образа с меткой: «postgres:16»; у слоя без имени — его номер. */
function imageTitle(image: DockerImage): string {
  if (!image.repository) return `без имени, ${image.id}`;
  const name = imageLabel(image.repository) || image.repository;
  return image.tag && image.tag !== 'latest' ? `${name}:${image.tag}` : name;
}

/** «12 образов занимают 4,5 ГБ. Не используются 3 — это 1,2 ГБ.» */
function imagesSentence(images: DockerImage[]): string {
  const size = (list: DockerImage[]) => list.reduce((sum, image) => sum + (image.sizeBytes ?? 0), 0);
  const idle = images.filter((image) => image.inUse === false);
  const count = images.length;
  const head = `${num(count)} ${plural(count, 'образ', 'образа', 'образов')} ${plural(count, 'занимает', 'занимают', 'занимают')} ${formatBytes(size(images))}.`;
  if (idle.length === 0) return head;
  return `${head} ${plural(idle.length, 'Не используется', 'Не используются', 'Не используются')} ${num(idle.length)} — это ${formatBytes(size(idle))}.`;
}

const IMAGE_GRID = 'grid grid-cols-[minmax(0,1fr)_4.75rem] items-baseline gap-x-3 sm:grid-cols-[minmax(0,1fr)_11rem_4.75rem]';

/**
 * Образы Docker: спрятаны за пунктирной ссылкой и читаются, только когда их открыли.
 * Только просмотр: лишние образы убирает очистка диска на экране «Система».
 */
const DockerImages: React.FC = () => {
  const {handleApiError} = useApp();
  const [open, setOpen] = useState(false);
  const [images, setImages] = useState<DockerImage[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setImages(await api.docker.images());
    } catch (err) {
      setError(handleApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void load();
  };

  return (
    <div className="surface-card max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <button type="button" aria-expanded={open} onClick={toggle} className="link-action min-h-[44px] text-base">
          Образы
        </button>
        {open && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="link-action min-h-[44px] text-sm disabled:opacity-50"
          >
            {loading ? 'Читаю…' : 'Обновить'}
          </button>
        )}
      </div>

      {open &&
        (error ? (
          <p className="mt-1 text-sm text-mute">{error}</p>
        ) : images === null ? (
          <p className="mt-1 text-sm text-mute">Читаю список образов…</p>
        ) : images.length === 0 ? (
          <p className="mt-1 text-sm text-mute">Образов нет.</p>
        ) : (
          <>
            <p className="mt-1 text-base text-ink">{imagesSentence(images)}</p>
            <div aria-hidden="true" className={`${IMAGE_GRID} mt-4 border-b border-ink pb-1.5 text-xs text-mute`}>
              <span>Образ</span>
              <span className="hidden sm:block">Создан</span>
              <span className="text-right">Размер</span>
            </div>
            <ul>
              {images.map((image) => (
                <li key={`${image.id}-${image.repository}-${image.tag}`} className={`${IMAGE_GRID} border-b border-rule py-3`}>
                  <span className="min-w-0">
                    <span
                      title={image.repository ? `${image.repository}:${image.tag ?? ''}` : image.id}
                      className={`block truncate text-base ${image.inUse === false ? 'text-mute' : 'font-bold text-ink'}`}
                    >
                      {imageTitle(image)}
                    </span>
                    {/* «Используется» — норма, о ней не пишем. */}
                    {image.inUse === false && <span className="block text-xs text-mute">не используется</span>}
                    {/* На узком экране столбца «Создан» нет — дата уходит под имя. */}
                    {image.createdAt && (
                      <span className="block text-xs text-mute sm:hidden">создан {formatWhen(image.createdAt)}</span>
                    )}
                  </span>
                  <span className="hidden text-sm text-mute tabular-nums sm:block">
                    <span className="sr-only">создан </span>
                    {image.createdAt ? new Date(image.createdAt).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'}) : '—'}
                  </span>
                  <span className="text-right text-sm text-ink tabular-nums">
                    <span className="sr-only">размер </span>
                    {image.sizeBytes !== null ? formatBytes(image.sizeBytes) : '—'}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-mute">
              Удалить отсюда нельзя: неиспользуемые образы убирает глубокая очистка диска на экране «Система».
            </p>
          </>
        ))}
    </div>
  );
};

const DockerScreen: React.FC = () => {
  const {logAction, showToast, handleApiError, settings} = useApp();
  const dockerQuery = useApiQuery('docker_list', api.docker.list);
  const [filter, setFilter] = useState<DockerFilter>('all');
  const [search, setSearch] = useState('');
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(new Set());
  // Раскрыта одна строка: действия и красное слово видны только у неё.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<{id: string; action: BusyAction} | null>(null);
  const [stopTarget, setStopTarget] = useState<DockerContainer | null>(null);
  const [stopping, setStopping] = useState(false);
  const [undo, setUndo] = useState<{container: DockerContainer; key: number} | null>(null);

  const [logsContainer, setLogsContainer] = useState<DockerContainer | null>(null);
  const [logsLines, setLogsLines] = useState<string[] | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logsCount, setLogsCount] = useState<DockerLogLines>(100);

  if (dockerQuery.loading) return <ScreenSkeleton />;
  if (dockerQuery.error || !dockerQuery.data) {
    return (
      <ErrorState
        message={dockerQuery.error ?? 'Не удалось получить список контейнеров'}
        onRetry={() => void dockerQuery.refetch()}
      />
    );
  }

  // Раскладка «Текст»: остановка обратима — контейнер запускается снова одним нажатием.
  // Поэтому вместо вопроса «вы уверены?» действие выполняется сразу, а рядом остаётся
  // возможность его вернуть. Вопрос приучает жать «да» не читая, отмена — нет.
  const undoInsteadOfConfirm = settings.layout === 'text';

  const containers = dockerQuery.data;
  const runningCount = containers.filter((c) => c.status === 'running').length;
  const otherCount = containers.length - runningCount;
  // Вкладки нужны, только когда есть и те и другие: вкладка с нулём никуда не ведёт.
  const showTabs = runningCount > 0 && otherCount > 0;
  const activeFilter: DockerFilter = showTabs ? filter : 'all';

  const query = search.trim().toLowerCase();
  const filtered = containers.filter((c) => {
    if (query && !c.name.toLowerCase().includes(query) && !c.image.toLowerCase().includes(query)) return false;
    if (activeFilter === 'running') return c.status === 'running';
    if (activeFilter === 'stopped') return c.status !== 'running';
    return true;
  });
  // Неработающие — наверх: ради них сюда и заходят. Порядок внутри каждой части прежний.
  const ordered = [
    ...filtered.filter((c) => c.status !== 'running'),
    ...filtered.filter((c) => c.status === 'running'),
  ];

  const handleStart = async (container: DockerContainer) => {
    setBusy({id: container.id, action: 'start'});
    // Контейнер запускают — предложение «запустить обратно» про него больше не нужно.
    setUndo((prev) => (prev?.container.id === container.id ? null : prev));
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
      setBusy(null);
    }
  };

  // После перезапуска отменять нечего, поэтому он одинаков во всех раскладках.
  const handleRestart = async (container: DockerContainer) => {
    setBusy({id: container.id, action: 'restart'});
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
      setBusy(null);
    }
  };

  /** Сама остановка — общая для шторки подтверждения и для остановки с отменой. */
  const stopContainer = async (container: DockerContainer) => {
    try {
      const res = await api.docker.stop(container.id);
      logAction({
        action: `Остановка контейнера ${container.name}`,
        module: 'Docker',
        status: 'success',
        result: res.message,
      });
      if (undoInsteadOfConfirm) {
        // Уведомление с отменой заменяет обычное: два сообщения об одном и том же не нужны.
        setUndo({container, key: Date.now()});
      } else {
        showToast({
          title: res.message,
          variant: 'info',
        });
      }
      setStopTarget(null);
      await dockerQuery.refetch();
    } catch (err) {
      const msg = handleApiError(err);
      logAction({
        action: `Остановка контейнера ${container.name}`,
        module: 'Docker',
        status: 'error',
        result: msg,
      });
      if (!(err instanceof ApiError && err.code === 'FORBIDDEN')) {
        showToast({
          title: `Не удалось остановить ${container.name}`,
          description: msg,
          variant: 'error',
        });
      }
    }
  };

  const handleConfirmStop = async () => {
    if (!stopTarget) return;
    setStopping(true);
    try {
      await stopContainer(stopTarget);
    } finally {
      setStopping(false);
    }
  };

  const requestStop = async (container: DockerContainer) => {
    if (!undoInsteadOfConfirm) {
      setStopTarget(container);
      return;
    }
    setBusy({id: container.id, action: 'stop'});
    try {
      await stopContainer(container);
    } finally {
      setBusy(null);
    }
  };

  const openLogs = async (container: DockerContainer, count: DockerLogLines = 100) => {
    setLogsContainer(container);
    setLogsCount(count);
    setLogsLines(null);
    setLogsError(null);
    setLogsLoading(true);
    try {
      const lines = await api.docker.logs(container.id, count);
      setLogsLines(lines);
    } catch (err) {
      setLogsError(handleApiError(err));
    } finally {
      setLogsLoading(false);
    }
  };

  /** Две ячейки с цифрами; подписи столбцов продублированы для тех, кто экран слушает. */
  const renderFigures = (cpu: number | null, memoryMb: number | null) => (
    <>
      <span className="text-right text-sm text-ink tabular-nums">
        <span className="sr-only">процессор </span>
        {formatCpu(cpu)}
      </span>
      <span className="text-right text-sm text-ink tabular-nums">
        <span className="sr-only">память </span>
        {formatMemory(memoryMb)}
      </span>
    </>
  );

  const renderContainer = (c: DockerContainer, nested = false) => {
    const isRunning = c.status === 'running';
    const busyAction = busy?.id === c.id ? busy.action : null;
    const isBusy = busyAction !== null;
    const open = expandedId === c.id;
    const image = imageLabel(c.image);
    const detailsId = `docker-details-${c.id}`;

    return (
      <li key={c.id} className="border-b border-rule">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setExpandedId(open ? null : c.id)}
          className={`${ROW_GRID} min-h-[48px] w-full py-3 text-left ${nested ? 'pl-4' : ''}`}
        >
          <span title={c.name} className={`truncate text-base font-bold ${isRunning ? 'text-ink' : 'text-mute'}`}>
            {c.name}
          </span>
          {/* У неработающего цифр нет — на их месте написано, что с ним. */}
          {isRunning ? (
            renderFigures(c.cpuPercent, c.memoryMb)
          ) : (
            <span className="col-span-2 text-right text-sm text-mute">{STATE_WORDS[c.status]}</span>
          )}
        </button>

        {open && (
          <div id={detailsId} className={`pb-3 ${nested ? 'pl-4' : ''}`}>
            <p className="text-sm break-words text-mute">
              {image ? `${image} · ` : ''}
              {statusWords(c.status, c.statusText)}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              {api.docker.canControl &&
                (isRunning ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRestart(c)}
                    className="min-h-[44px] bg-wash px-4 text-sm text-ink disabled:opacity-50"
                  >
                    {busyAction === 'restart' ? 'Перезапускаю…' : 'Перезапустить'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleStart(c)}
                    className="min-h-[44px] bg-accent px-4 text-sm text-on-accent disabled:opacity-50"
                  >
                    {busyAction === 'start' ? 'Запускаю…' : 'Запустить'}
                  </button>
                ))}
              <button type="button" onClick={() => void openLogs(c)} className="link-action min-h-[44px]">
                Журнал
              </button>
              {api.docker.canControl && isRunning && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void requestStop(c)}
                  className="link-action min-h-[44px] !text-danger disabled:opacity-50"
                >
                  {busyAction === 'stop' ? 'Останавливаю…' : 'Остановить'}
                </button>
              )}
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-10">
      <div className="space-y-4">
        {containers.length > 0 && (
          <p className="text-base text-ink">{summarySentence(containers.length, runningCount)}</p>
        )}

        {showTabs && (
          <div className="flex flex-wrap gap-x-1 gap-y-1">
            {(
              [
                {key: 'all', label: `Все ${containers.length}`},
                {key: 'running', label: `Работают ${runningCount}`},
                {key: 'stopped', label: `Не работают ${otherCount}`},
              ] as const
            ).map((tab) => {
              const active = activeFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  aria-pressed={active}
                  className={`min-h-[44px] px-3 text-sm whitespace-nowrap ${
                    active ? 'bg-accent font-bold text-on-accent' : 'link-action'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        )}

        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Найти по названию или образу"
          aria-label="Найти контейнер"
          className="min-h-[44px] w-full max-w-md rounded-ui px-3 text-base"
        />
      </div>

      {ordered.length === 0 ? (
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
        // Одна таблица во всю ширину и на широком экране: в две колонки цифры перестают сравниваться.
        <div className="max-w-3xl">
          <div aria-hidden="true" className={`${ROW_GRID} border-b border-ink pb-1.5 text-xs text-mute`}>
            <span>Контейнер</span>
            <span className="text-right">Процессор</span>
            <span className="text-right">Память</span>
          </div>
          <ul>
            {groupContainers(ordered, search.trim() !== '').map((item) => {
              if (item.kind === 'single') return renderContainer(item.container);
              const members = item.containers;
              const up = members.filter((c) => c.status === 'running');
              const down = members.length - up.length;
              // Группа, где что-то не работает, раскрыта сама; нажатие меняет это на обратное.
              const open = down > 0 !== openGroups.has(item.name);
              const listId = `docker-group-${item.name}`;
              return (
                <li key={`group-${item.name}`} className="border-b border-rule">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={listId}
                    onClick={() =>
                      setOpenGroups((prev) => {
                        const next = new Set(prev);
                        if (!next.delete(item.name)) next.add(item.name);
                        return next;
                      })
                    }
                    className={`${ROW_GRID} min-h-[48px] w-full py-3 text-left`}
                  >
                    <span className="min-w-0">
                      <span className="text-base font-bold text-ink">{item.name}</span>{' '}
                      <span className="text-sm text-mute">
                        — {members.length}&nbsp;{plural(members.length, 'контейнер', 'контейнера', 'контейнеров')}
                        {down > 0 ? `, работают ${up.length} из ${members.length}` : ''}
                      </span>
                    </span>
                    {/* В сумме только работающие: у остановленных расхода нет. */}
                    {renderFigures(sumKnown(up.map((c) => c.cpuPercent)), sumKnown(up.map((c) => c.memoryMb)))}
                  </button>
                  {open && (
                    <ul id={listId} className="border-t border-rule [&>li:last-child]:border-b-0">
                      {members.map((c) => renderContainer(c, true))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <UpdatesSection onChanged={() => void dockerQuery.refetch()} />

      <DockerImages />

      {undo && (
        <UndoNotice
          key={undo.key}
          name={undo.container.name}
          onUndo={() => void handleStart(undo.container)}
          onClose={() => setUndo(null)}
        />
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
                  Последние {num(logsCount)}&nbsp;строк журнала
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void openLogs(logsContainer, logsCount)}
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

            <div className="mt-2 flex flex-wrap items-center gap-x-1 text-sm">
              {LOG_LINE_CHOICES.map((count) => (
                <button
                  key={count}
                  type="button"
                  aria-pressed={logsCount === count}
                  onClick={() => void openLogs(logsContainer, count)}
                  className={`min-h-[44px] px-3 tabular-nums ${
                    logsCount === count ? 'bg-accent font-bold text-on-accent' : 'link-action'
                  }`}
                >
                  {num(count)}
                </button>
              ))}
              {/* Файл отдаёт сервер: в нём до 10 000 последних строк и не больше 5 МБ. */}
              <a
                href={api.docker.logFileUrl(logsContainer.id)}
                download
                className="link-action ml-auto inline-flex min-h-[44px] items-center"
              >
                Скачать весь журнал
              </a>
            </div>

            <div className="mt-2 flex-1 overflow-y-auto bg-wash p-3 text-xs leading-relaxed text-ink">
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
                    onClick={() => void openLogs(logsContainer, logsCount)}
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
