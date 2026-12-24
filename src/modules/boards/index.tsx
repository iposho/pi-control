import React from 'react';
import {CircuitBoard} from 'lucide-react';
import {api, formatUptime, type Board} from '../../api/client';
import {ErrorState, ScreenSkeleton} from '../../components/States';
import {useApiQuery} from '../../hooks/useApiQuery';
import type {AppModule} from '../../types/module';
import {formatBytes, formatWhen} from '../../utils/format';
import {boardsSummary, signalLabel} from './words';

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

const BoardCard: React.FC<{board: Board}> = ({board}) => (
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
  </section>
);

const BoardsScreen: React.FC = () => {
  const boards = useApiQuery('boards', api.boards.list);
  if (boards.error && !boards.data) return <ErrorState message={boards.error} onRetry={() => void boards.refetch()} />;
  if (!boards.data) return <ScreenSkeleton />;
  const summary = boardsSummary(boards.data);
  return (
    <div className="space-y-8">
      <p className={`max-w-2xl text-xl font-bold ${levelClass(summary.level)}`}>
        {summary.text.replace(/^./, (letter) => letter.toUpperCase())}.
      </p>
      <p className="max-w-2xl text-sm text-mute">
        Платы ESP32 пишут о себе раз в десять секунд. Три минуты тишины — устройство считается замолчавшим.
      </p>
      <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2 xl:grid-cols-3">
        {boards.data.map((board) => (
          <BoardCard key={board.id} board={board} />
        ))}
      </div>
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
