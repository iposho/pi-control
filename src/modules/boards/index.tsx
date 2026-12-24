import React from 'react';
import {CircuitBoard} from 'lucide-react';
import {api, formatUptime, type Board, type JobInfo} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {Sparkline} from '../../components/Sparkline';
import {useApp} from '../../context/AppContext';
import {ErrorState, ScreenSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatBytes, formatWhen} from '../../utils/format';
import {boardsSummary, historyLine, signalLabel, type HistoryDay} from './words';

const levelClass = (level: 'warn' | 'danger' | null) =>
  level === 'danger' ? 'text-danger' : level === 'warn' ? 'text-warn' : 'text-ink';

const BoardsWidget: React.FC = () => {
  const boards = useApiQuery('boards', api.boards.list);
  const summary = boards.data ? boardsSummary(boards.data) : null;
  return (
    <div className="surface-card flex h-full flex-col justify-between gap-3.5">
      <div className="flex items-center gap-2.5">
        <CircuitBoard className="h-[18px] w-[18px] text-ink" />
        <span className="text-base font-bold text-ink">Датчики</span>
      </div>
      <p className={`text-sm ${summary ? levelClass(summary.level) : 'text-mute'}`}>
        {summary ? summary.text.replace(/^./, (letter) => letter.toUpperCase()) : boards.error ? 'Нет данных' : 'Загрузка…'}
      </p>
    </div>
  );
};

const Row: React.FC<{label: string; children: React.ReactNode}> = ({label, children}) => (
  <div className="flex items-baseline justify-between gap-4 border-b border-rule py-2 text-sm">
    <dt className="text-mute">{label}</dt>
    <dd className="text-right text-ink tabular-nums">{children}</dd>
  </div>
);

const shortDay = (day: string) => `${Number(day.slice(8))}.${day.slice(5, 7)}`;

/** Обрывы по дням столбиками и строка о том, стало ли лучше. */
const History: React.FC<{days: HistoryDay[] | undefined; loading: boolean}> = ({days, loading}) => {
  if (!days) return <p className="mt-3 text-xs text-mute">{loading ? 'Считаю историю за две недели…' : 'Истории нет.'}</p>;
  const top = Math.max(1, ...days.map((day) => day.drops));
  const signals = days.map((day) => day.signalDbm).filter((value): value is number => value !== null);
  return (
    <div className="mt-4">
      <p className="text-sm text-ink">{historyLine(days)}</p>
      {days.some((day) => day.drops > 0) && (
        <>
          <div className="mt-2 flex h-12 items-end gap-px" role="img" aria-label={`Обрывы связи по дням: ${days.map((day) => `${shortDay(day.day)} — ${day.drops}`).join(', ')}`}>
            {days.map((day) => (
              <span
                key={day.day}
                title={`${shortDay(day.day)}: обрывов ${day.drops}${day.signalDbm !== null ? `, сигнал ${String(day.signalDbm).replace('-', '−')} дБм` : ''}`}
                className={`min-h-px flex-1 ${day.drops > 0 ? 'bg-ink' : 'bg-rule'}`}
                style={{height: `${Math.max(2, (day.drops / top) * 100)}%`}}
              />
            ))}
          </div>
          <p className="mt-1 flex justify-between text-xs text-mute tabular-nums">
            <span>{shortDay(days[0].day)}</span>
            <span>обрывов в день, до {top}</span>
            <span>{shortDay(days[days.length - 1].day)}</span>
          </p>
        </>
      )}
      {signals.length > 1 && (
        <p className="mt-2 flex items-center justify-between gap-3 text-xs text-mute">
          <span>
            Сигнал по дням: от {String(Math.min(...signals)).replace('-', '−')} до {String(Math.max(...signals)).replace('-', '−')}&nbsp;дБм
          </span>
          <Sparkline values={days.map((day) => day.signalDbm)} width={96} height={24} label="Средний сигнал Wi-Fi по дням" />
        </p>
      )}
    </div>
  );
};

const BoardCard: React.FC<{board: Board; days: HistoryDay[] | undefined; historyLoading: boolean; onFlash: ((board: Board) => void) | null; busy: boolean}> = ({board, days, historyLoading, onFlash, busy}) => (
  <section className="surface-card">
    <p className="text-xs text-mute">
      {board.name} · <span className="font-mono-data">{board.id}</span>
    </p>
    <h2 className={`section-title mt-0.5 ${board.online ? (board.problems.length > 0 ? 'text-warn' : 'text-ink') : 'text-danger'}`}>
      {board.online ? (board.problems.length > 0 ? 'На связи, есть сбои' : 'На связи') : 'Молчит'}
    </h2>
    {!board.online && (
      <p className="mt-1 text-sm text-mute">
        {board.lastSeenAt ? `Последнее сообщение — ${formatWhen(board.lastSeenAt)}.` : 'Сообщений от устройства в базе нет.'}
      </p>
    )}
    {board.problems.length > 0 && (
      <ul className="mt-2 text-sm text-ink">
        {board.problems.map((problem) => (
          <li key={problem}>— {problem}</li>
        ))}
      </ul>
    )}
    <dl className="mt-3">
      {board.signalDbm !== null && (
        <Row label="Сигнал Wi-Fi">
          <span className={board.signalDbm < -80 ? 'font-bold text-danger' : ''}>{signalLabel(board.signalDbm)}</span>, {String(board.signalDbm).replace('-', '−')}&nbsp;дБм
        </Row>
      )}
      {board.uptimeSeconds !== null && <Row label="Работает без перезагрузки">{formatUptime(board.uptimeSeconds)}</Row>}
      {board.dropsDay > 0 && <Row label="Обрывов связи за сутки">{board.dropsDay}</Row>}
      {board.firmware && (
        <Row label="Прошивка">
          {board.firmware}
          {board.firmwareBuild && <span className="block text-xs text-mute">собрана {board.firmwareBuild}</span>}
        </Row>
      )}
      {board.address && <Row label="Адрес">{board.address}</Row>}
      {board.freeMemoryBytes !== null && <Row label="Свободно памяти">{formatBytes(board.freeMemoryBytes)}</Row>}
      {board.resetReason && <Row label="Причина последнего запуска">{board.resetReason}</Row>}
    </dl>
    <History days={days} loading={historyLoading} />
    {onFlash && (
      <div className="mt-4">
        <button type="button" disabled={!board.online || busy} onClick={() => onFlash(board)} className="btn bg-wash min-h-[40px] px-3 text-sm text-ink disabled:opacity-50">
          Обновить прошивку…
        </button>
        {!board.online && <p className="mt-1 text-xs text-mute">Плата молчит — команду она не получит.</p>}
      </div>
    )}
  </section>
);

const BoardsScreen: React.FC = () => {
  const {showToast, logAction, updateActionLog} = useApp();
  const boards = useApiQuery('boards', api.boards.list);
  const history = useApiQuery('boards-history', api.boards.history);
  const firmware = useApiQuery('boards-firmware', api.boards.firmware);
  const picker = React.useRef<HTMLInputElement>(null);
  const target = React.useRef<Board | null>(null);
  const [chosen, setChosen] = React.useState<{board: Board; file: File} | null>(null);
  const [job, setJob] = React.useState<JobInfo | null>(null);
  const alive = React.useRef(true);
  React.useEffect(() => () => void (alive.current = false), []);

  if (boards.error && !boards.data) return <ErrorState message={boards.error} onRetry={() => void boards.refetch()} />;
  if (!boards.data) return <ScreenSkeleton />;
  const summary = boardsSummary(boards.data);

  const flash = async () => {
    if (!chosen) return;
    const {board, file} = chosen;
    setChosen(null);
    const logId = logAction({action: `Прошивка платы «${board.name}»`, module: 'Датчики', status: 'running', result: 'Отправляю файл...'});
    try {
      const {jobId} = await api.boards.flash(board.id, file);
      for (;;) {
        const info = await api.jobs.get(jobId);
        if (!alive.current) return;
        setJob(info);
        if (info.status === 'done' || info.status === 'failed') {
          updateActionLog(logId, {status: info.status === 'done' ? 'success' : 'error', result: info.message});
          showToast({title: info.status === 'done' ? 'Прошивка обновлена' : 'Прошивка не обновилась', description: info.message, variant: info.status === 'done' ? 'success' : 'error'});
          break;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 3000));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Не удалось начать';
      updateActionLog(logId, {status: 'error', result: message});
      showToast({title: 'Прошивка не началась', description: message, variant: 'error'});
    }
    setJob(null);
    void boards.refetch();
  };

  return (
    <div className="space-y-8">
      <p className={`max-w-2xl text-xl font-bold ${levelClass(summary.level)}`}>
        {summary.text.replace(/^./, (letter) => letter.toUpperCase())}.
      </p>
      <p className="max-w-2xl text-sm text-mute">
        Платы ESP32 пишут о себе раз в десять секунд. Три минуты тишины — устройство считается замолчавшим.
      </p>
      {job && (
        <p className="max-w-2xl border-l-2 border-ink pl-3 text-sm text-ink" role="status">
          {job.message}
        </p>
      )}
      <input
        ref={picker}
        type="file"
        accept=".bin,application/octet-stream"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file && target.current) setChosen({board: target.current, file});
        }}
      />
      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2 xl:grid-cols-3">
        {boards.data.map((board) => (
          <BoardCard
            key={board.id}
            board={board}
            days={history.data?.[board.id] ?? (history.data ? [] : undefined)}
            historyLoading={history.loading}
            busy={job !== null}
            onFlash={
              firmware.data?.canFlash
                ? (item) => {
                    target.current = item;
                    picker.current?.click();
                  }
                : null
            }
          />
        ))}
      </div>
      <ConfirmAction
        open={chosen !== null}
        title={chosen ? `Прошить плату «${chosen.board.name}»?` : ''}
        description={
          chosen
            ? `Файл ${chosen.file.name}, ${formatBytes(chosen.file.size)}. Сейчас на плате ${chosen.board.firmware ?? 'неизвестная версия'}. Плата скачает файл, запишет его и перезапустится — это до четырёх минут, показаний в это время не будет. Файл от другой платы она может принять и перестать работать: тогда поможет только прошивка по проводу.`
            : ''
        }
        confirmLabel="Прошить"
        danger
        onConfirm={() => {
          void flash();
        }}
        onClose={() => setChosen(null)}
      />
    </div>
  );
};

export const boardsModule: AppModule = {
  id: 'boards',
  title: 'Датчики',
  icon: CircuitBoard,
  Widget: BoardsWidget,
  Screen: BoardsScreen,
};
