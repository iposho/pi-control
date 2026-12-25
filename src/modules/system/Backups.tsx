import {RestoreSection} from './Restore';
import {TimeField} from '../../components/TimeField';
import React, {useEffect, useState} from 'react';
import {
  api,
  type BackupFile,
  type BackupSchedule,
  type BackupScheduleChange,
  type BackupSettings,
  type BackupsInfo,
} from '../../api/client';
import {ConfirmAction} from '../../components/ConfirmAction';
import {useApp} from '../../context/AppContext';
import {useApiQuery} from '../../hooks/useApiQuery';
import {formatBytes, formatWhen, num, plural} from '../../utils/format';

const NBSP = '\u00a0';
const GIB = 1024 ** 3;
const MODULE = 'Система';

/** Дни недели в привычном порядке; номера — как в cron: 0 — воскресенье. */
const WEEK: {day: number; short: string; phrase: string}[] = [
  {day: 1, short: 'пн', phrase: 'понедельникам'},
  {day: 2, short: 'вт', phrase: 'вторникам'},
  {day: 3, short: 'ср', phrase: 'средам'},
  {day: 4, short: 'чт', phrase: 'четвергам'},
  {day: 5, short: 'пт', phrase: 'пятницам'},
  {day: 6, short: 'сб', phrase: 'субботам'},
  {day: 0, short: 'вс', phrase: 'воскресеньям'},
];

/** «каждый день», «по будням», «по понедельникам, средам и пятницам». */
export function daysPhrase(days: 'daily' | number[]): string {
  if (days === 'daily' || days.length === 7) return 'каждый день';
  const set = new Set(days);
  if (set.size === 5 && [1, 2, 3, 4, 5].every((day) => set.has(day))) return 'по будням';
  if (set.size === 2 && set.has(0) && set.has(6)) return 'по выходным';
  const names = WEEK.filter((item) => set.has(item.day)).map((item) => item.phrase);
  return `по ${names.length > 1 ? `${names.slice(0, -1).join(', ')} и ${names.at(-1)}` : names[0]}`;
}

/** Байты → гигабайты для поля ввода: «10», «2,5». */
const toGb = (bytes: number) => String(Math.round((bytes / GIB) * 100) / 100).replace('.', ',');

/** Поле ввода → байты; null — не число. */
function fromGb(text: string): number | null {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(value) && value >= 0 ? Math.round(value * GIB) : null;
}

const SWITCHES: {key: 'dockerVolumes' | 'portainerVolume' | 'supabaseData' | 'supabaseVolumes' | 'stopN8n'; title: string; hint: string}[] = [
  {key: 'dockerVolumes', title: 'Тома Docker', hint: 'данные n8n и mosquitto'},
  {key: 'portainerVolume', title: 'Том Portainer', hint: 'настройки панели Docker; легко завести заново'},
  {key: 'supabaseData', title: 'Данные Supabase', hint: 'дамп базы и файлы Storage'},
  {key: 'supabaseVolumes', title: 'Сырые тома Supabase', hint: 'обычно не нужны: дамп базы надёжнее и меньше'},
  {key: 'stopN8n', title: 'Останавливать n8n на время копирования', hint: 'копия его данных получается целой; сценарии в эти минуты не работают'},
];

const inputClass =
  'min-h-[40px] rounded-ui border border-rule bg-paper px-2 text-base tabular-nums text-ink disabled:opacity-50';
const buttonClass =
  'min-h-[44px] rounded-ui bg-wash px-4 text-sm font-medium text-ink transition-colors hover:bg-wash-2 disabled:opacity-50';

type Place = 'local' | 'remote';

const FileList: React.FC<{
  title: string;
  files: BackupFile[];
  canManage: boolean;
  onRemove: (file: BackupFile) => void;
}> = ({title, files, canManage, onRemove}) => (
  <div className="mt-4">
    <h3 className="text-sm font-bold text-ink">{title}</h3>
    {files.length === 0 ? (
      <p className="mt-1 text-sm text-mute">Копий нет.</p>
    ) : (
      <ul className="mt-1 divide-y divide-rule text-sm">
        {files.map((file) => (
          <li key={file.name} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
            <span className="min-w-0 break-all text-ink">{file.name}</span>
            <span className="flex items-baseline gap-x-4 whitespace-nowrap text-mute">
              <span className="tabular-nums">
                {formatWhen(file.at)}, {formatBytes(file.sizeBytes)}
              </span>
              {canManage && (
                <button type="button" onClick={() => onRemove(file)} className="link-action min-h-[32px] !text-danger">
                  удалить
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
    )}
  </div>
);

/** Когда копия делается сама, и действия: изменить время и дни, выключить, включить. */
const Schedule: React.FC<{canManage: boolean}> = ({canManage}) => {
  const {logAction, showToast, handleApiError} = useApp();
  const query = useApiQuery('backups_schedule', api.backups.getSchedule, {autoRefresh: false});
  const [editing, setEditing] = useState(false);
  const [time, setTime] = useState('08:00');
  const [days, setDays] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);

  const schedule = query.data;
  if (!schedule) {
    return <p className="mt-2 text-xs text-mute">{query.error ? 'Расписание копирования не загрузилось.' : 'Узнаю расписание…'}</p>;
  }

  const save = async (change: BackupScheduleChange, action: string) => {
    setSaving(true);
    try {
      const next = await api.backups.saveSchedule(change);
      query.setData(next);
      setEditing(false);
      const result =
        next.enabled && next.time && next.days
          ? `Копия делается ${daysPhrase(next.days)} в ${next.time}`
          : 'Автоматическое копирование выключено';
      logAction({action, module: MODULE, status: 'success', result});
      showToast({title: action, description: result, variant: 'success'});
    } catch (error) {
      const message = handleApiError(error);
      logAction({action, module: MODULE, status: 'error', result: message});
      showToast({title: `${action}: не получилось`, description: message, variant: 'error'});
    } finally {
      setSaving(false);
      setConfirmOff(false);
    }
  };

  if (!schedule.editable || !schedule.time || !schedule.days) {
    return (
      <p className="mt-2 text-sm text-mute">
        {schedule.enabled === false ? 'Автоматическое копирование выключено. ' : ''}
        {schedule.reason ?? 'Расписание копирования неизвестно.'}
      </p>
    );
  }

  const current: BackupScheduleChange = {enabled: schedule.enabled === true, time: schedule.time, days: schedule.days};
  const startEditing = () => {
    setTime(current.time);
    setDays(current.days === 'daily' ? WEEK.map((item) => item.day) : current.days);
    setEditing(true);
  };
  const toggleDay = (day: number) => setDays((list) => (list.includes(day) ? list.filter((item) => item !== day) : [...list, day]));
  const timeValid = /^([01]\d|2[0-3]):[0-5]\d$/.test(time);

  return (
    <div className="mt-2 text-sm text-ink">
      <p>
        {current.enabled ? (
          <>
            Копия делается {daysPhrase(current.days)} в{NBSP}
            {current.time} по времени сервера.
          </>
        ) : (
          <>
            Сама копия сейчас не делается: автоматическое копирование выключено. Было — {daysPhrase(current.days)} в{NBSP}
            {current.time}.
          </>
        )}
        {canManage && !editing && (
          <>
            {' '}
            <button type="button" onClick={startEditing} disabled={saving} className="link-action min-h-[32px]">
              изменить время и дни
            </button>
            ,{' '}
            {current.enabled ? (
              <button type="button" onClick={() => setConfirmOff(true)} disabled={saving} className="link-action min-h-[32px]">
                выключить
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void save({...current, enabled: true}, 'Автоматическое копирование включено')}
                disabled={saving}
                className="link-action min-h-[32px]"
              >
                включить
              </button>
            )}
          </>
        )}
      </p>

      {editing && (
        <div className="mt-3">
          <label className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
            <span className="text-mute">Время сервера</span>
            <TimeField value={time} onChange={setTime} />
          </label>
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Дни недели">
            {WEEK.map((item) => {
              const active = days.includes(item.day);
              return (
                <button
                  key={item.day}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleDay(item.day)}
                  className={`min-h-[40px] min-w-[40px] px-2.5 text-sm ${active ? 'bg-accent font-bold text-on-accent' : 'bg-wash text-ink'}`}
                >
                  {item.short}
                </button>
              );
            })}
          </div>
          {days.length === 0 && <p className="mt-1 text-xs text-danger">Выберите хотя бы один день или выключите копирование.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button
              type="button"
              disabled={saving || !timeValid || days.length === 0}
              onClick={() => void save({enabled: current.enabled, time, days: days.length === 7 ? 'daily' : days}, 'Расписание копирования изменено')}
              className={buttonClass}
            >
              {saving ? 'Сохраняю…' : 'Сохранить расписание'}
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={saving} className="link-action min-h-[44px]">
              отмена
            </button>
          </div>
        </div>
      )}

      <ConfirmAction
        open={confirmOff}
        title="Выключить автоматическое копирование?"
        description={`Копии перестанут делаться сами — ${daysPhrase(current.days)} в ${current.time}. Старые копии останутся, новую можно сделать вручную. Включить обратно можно здесь же.`}
        confirmLabel="Выключить копирование"
        danger
        loading={saving}
        onConfirm={() => void save({...current, enabled: false}, 'Автоматическое копирование выключено')}
        onClose={() => setConfirmOff(false)}
      />
    </div>
  );
};

/** Черновик настроек: размеры — текстом в гигабайтах, как их вводит человек. */
interface Draft {
  keepDays: string;
  maxArchiveGb: string;
  minFreeGb: string;
  flags: Pick<BackupSettings, 'dockerVolumes' | 'portainerVolume' | 'supabaseData' | 'supabaseVolumes' | 'stopN8n'>;
  exclude: string[];
}

const toDraft = (settings: BackupSettings): Draft => ({
  keepDays: String(settings.keepDays),
  maxArchiveGb: toGb(settings.maxArchiveBytes),
  minFreeGb: toGb(settings.minDriveFreeBytes),
  flags: {
    dockerVolumes: settings.dockerVolumes,
    portainerVolume: settings.portainerVolume,
    supabaseData: settings.supabaseData,
    supabaseVolumes: settings.supabaseVolumes,
    stopN8n: settings.stopN8n,
  },
  exclude: settings.exclude,
});

/** Черновик → настройки или объяснение, что в нём не так. */
function fromDraft(draft: Draft): {settings: BackupSettings} | {problem: string} {
  const keepDays = Number(draft.keepDays);
  if (!/^\d+$/.test(draft.keepDays.trim()) || keepDays < 1 || keepDays > 30) return {problem: 'Хранить копии можно от 1 до 30 дней.'};
  const maxArchiveBytes = fromGb(draft.maxArchiveGb);
  if (maxArchiveBytes === null || maxArchiveBytes < GIB || maxArchiveBytes > 100 * GIB) return {problem: 'Наибольший размер архива — от 1 до 100 ГБ.'};
  const minDriveFreeBytes = fromGb(draft.minFreeGb);
  if (minDriveFreeBytes === null || minDriveFreeBytes > 50 * GIB) return {problem: 'Запас места в облаке — от 0 до 50 ГБ.'};
  return {settings: {keepDays, maxArchiveBytes, minDriveFreeBytes, ...draft.flags, exclude: draft.exclude}};
}

/** Та же проверка, что на сервере, но с ответом сразу: почему папку нельзя добавить. */
function folderProblem(folder: string, existing: string[]): string | null {
  if (!folder.startsWith('/')) return 'Нужен полный путь, он начинается с «/»: например, /home/posho/Видео.';
  if (folder.length > 200) return 'Путь длиннее 200 знаков.';
  if (!/^\/[\p{L}\p{N} ._\-/@+]*$/u.test(folder)) return 'В пути допустимы только буквы, цифры, пробел и знаки . _ - / @ +';
  if (folder.split('/').includes('..')) return 'В пути не должно быть «..».';
  if (existing.includes(folder)) return 'Эта папка уже в списке.';
  if (existing.length >= 30) return 'В списке уже 30 папок — больше нельзя.';
  return null;
}

const SettingsSection: React.FC = () => {
  const {settings: appSettings, logAction, showToast, handleApiError} = useApp();
  const query = useApiQuery('backups_settings', api.backups.getSettings, {autoRefresh: false});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [folder, setFolder] = useState('');
  const [folderError, setFolderError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Черновик заводится один раз, когда настройки пришли: фоновые обновления не стирают то, что человек уже ввёл.
  useEffect(() => {
    if (query.data && draft === null) setDraft(toDraft(query.data));
  }, [query.data, draft]);

  if (!query.data || !draft) {
    return (
      <div className="surface-card">
        <h2 className="section-title text-ink">Настройки копирования</h2>
        <p className="mt-2 text-sm text-mute">
          {query.error ? `Настройки не загрузились: ${query.error}` : 'Загружаю настройки…'}{' '}
          {query.error && (
            <button type="button" onClick={() => void query.refetch()} className="link-action min-h-[32px]">
              повторить
            </button>
          )}
        </p>
      </div>
    );
  }

  const parsed = fromDraft(draft);
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(query.data));
  const textLayout = appSettings.layout === 'text';
  const patch = (next: Partial<Draft>) => setDraft({...draft, ...next});

  const addFolder = () => {
    const value = folder.trim().replace(/(.)\/+$/, '$1');
    if (value === '') return;
    const problem = folderProblem(value, draft.exclude);
    setFolderError(problem);
    if (problem) return;
    patch({exclude: [...draft.exclude, value]});
    setFolder('');
  };

  const save = async () => {
    if (!('settings' in parsed)) return;
    setSaving(true);
    const action = 'Настройки копирования изменены';
    try {
      const saved = await api.backups.saveSettings(parsed.settings);
      query.setData(saved);
      setDraft(toDraft(saved));
      const result = `Хранить ${saved.keepDays}${NBSP}${plural(saved.keepDays, 'день', 'дня', 'дней')}, архив до ${formatBytes(saved.maxArchiveBytes)}. Подействует со следующей копии.`;
      logAction({action, module: MODULE, status: 'success', result});
      showToast({title: 'Настройки копирования сохранены', description: 'Подействуют со следующей копии.', variant: 'success'});
    } catch (error) {
      const message = handleApiError(error);
      logAction({action, module: MODULE, status: 'error', result: message});
      showToast({title: 'Настройки копирования не сохранены', description: message, variant: 'error'});
    } finally {
      setSaving(false);
    }
  };

  const keepInput = (
    <input
      type="text"
      inputMode="numeric"
      value={draft.keepDays}
      onChange={(event) => patch({keepDays: event.target.value})}
      aria-label="Сколько дней хранить копии"
      className={`${inputClass} ${textLayout ? 'w-12 text-center' : 'w-20 text-right'} tabular-nums`}
    />
  );
  const sizeInput = (key: 'maxArchiveGb' | 'minFreeGb', label: string) => (
    <input
      type="text"
      inputMode="decimal"
      value={draft[key]}
      onChange={(event) => patch({[key]: event.target.value})}
      aria-label={label}
      className={`${inputClass} ${textLayout ? 'w-14 text-center' : 'w-20 text-right'} tabular-nums`}
    />
  );
  const keepWord = plural(Number(draft.keepDays) || 0, 'день', 'дня', 'дней');

  return (
    <div className="surface-card">
      <h2 className="section-title text-ink">Настройки копирования</h2>
      <p className="mt-2 text-sm text-mute">Изменения подействуют со следующей копии — на ту, что уже идёт, они не влияют.</p>

      {textLayout ? (
        <div className="mt-3 space-y-2 text-base text-ink">
          <p>
            Хранить копии {keepInput} {keepWord} — и на сервере, и в облаке.
          </p>
          <p>
            Не делать архив больше {sizeInput('maxArchiveGb', 'Наибольший размер архива, ГБ')}
            {NBSP}ГБ.
          </p>
          <p>
            Оставлять в облаке не меньше {sizeInput('minFreeGb', 'Запас места в облаке, ГБ')}
            {NBSP}ГБ свободными.
          </p>
        </div>
      ) : (
        <dl className="mt-2 divide-y divide-rule text-sm">
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-mute">Хранить копии на сервере и в облаке</dt>
            <dd className="flex shrink-0 items-center gap-2 text-ink">
              {keepInput}
              <span className="w-9 text-faint">{keepWord}</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-mute">Наибольший размер архива</dt>
            <dd className="flex shrink-0 items-center gap-2 text-ink">
              {sizeInput('maxArchiveGb', 'Наибольший размер архива, ГБ')}
              <span className="w-9 text-faint">ГБ</span>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 py-2">
            <dt className="text-mute">Оставлять свободным в облаке</dt>
            <dd className="flex shrink-0 items-center gap-2 text-ink">
              {sizeInput('minFreeGb', 'Запас места в облаке, ГБ')}
              <span className="w-9 text-faint">ГБ</span>
            </dd>
          </div>
        </dl>
      )}

      <h3 className="mt-5 text-sm font-bold text-ink">Что попадает в копию</h3>
      <p className="mt-1 text-sm text-mute">Домашняя папка копируется всегда. Остальное — по выбору:</p>
      <ul className="mt-1">
        {SWITCHES.map((item) => (
          <li key={item.key}>
            <label className="flex min-h-[44px] cursor-pointer items-start gap-3 py-2 text-base text-ink">
              <input
                type="checkbox"
                checked={draft.flags[item.key]}
                onChange={(event) => patch({flags: {...draft.flags, [item.key]: event.target.checked}})}
                className="mt-0.5 h-5 w-5 shrink-0 accent-ink"
              />
              <span>
                {item.title}
                <span className="block text-sm text-mute">{item.hint}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>

      <h3 className="mt-5 text-sm font-bold text-ink">Что в копию не попадает</h3>
      <p className="mt-1 text-sm text-mute">
        Всегда пропускаются кэш, node_modules, .git, журналы и папка Downloads — это встроено в скрипт и здесь не меняется.
      </p>
      {draft.exclude.length > 0 ? (
        <ul className="mt-2 divide-y divide-rule text-sm">
          {draft.exclude.map((item) => (
            <li key={item} className="flex items-baseline justify-between gap-4 py-2">
              <span className="min-w-0 break-all text-ink">{item}</span>
              <button
                type="button"
                onClick={() => patch({exclude: draft.exclude.filter((other) => other !== item)})}
                className="link-action min-h-[32px] whitespace-nowrap"
              >
                убрать
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-mute">Своих исключений нет.</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <input
          type="text"
          value={folder}
          onChange={(event) => {
            setFolder(event.target.value);
            setFolderError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addFolder();
            }
          }}
          placeholder="/home/posho/папка"
          aria-label="Папка, которую не копировать"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${inputClass} min-w-0 flex-1 !text-sm`}
        />
        <button type="button" onClick={addFolder} disabled={folder.trim() === ''} className="link-action min-h-[44px] whitespace-nowrap text-sm disabled:opacity-50">
          не копировать эту папку
        </button>
      </div>
      {folderError && <p className="mt-1 text-xs text-danger">{folderError}</p>}

      {'problem' in parsed && <p className="mt-4 text-sm text-danger">{parsed.problem}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="button" onClick={() => void save()} disabled={!dirty || saving || 'problem' in parsed} className={buttonClass}>
          {saving ? 'Сохраняю…' : 'Сохранить настройки'}
        </button>
        {dirty && !saving && (
          <button type="button" onClick={() => setDraft(toDraft(query.data as BackupSettings))} className="link-action min-h-[44px] text-sm">
            вернуть как было
          </button>
        )}
      </div>
    </div>
  );
};

/** Раздел «Резервные копии»: сводка, расписание, файлы с удалением и настройки копирования. */
export const BackupsSection: React.FC<{
  info: BackupsInfo;
  /** Открыть подтверждение «сделать копию сейчас» — им управляет экран «Система». */
  onRun: () => void;
  /** Список копий изменился: перечитать. */
  onChanged: () => void;
}> = ({info, onRun, onChanged}) => {
  const {settings, logAction, showToast, handleApiError} = useApp();
  const [showFiles, setShowFiles] = useState(false);
  const [removing, setRemoving] = useState<{place: Place; file: BackupFile} | null>(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    const {place, file} = removing;
    const action = place === 'local' ? `Удаление копии с сервера: ${file.name}` : `Удаление копии из облака: ${file.name}`;
    setBusy(true);
    try {
      const result = await api.backups.remove(place, file.name);
      logAction({action, module: MODULE, status: 'success', result: result.message});
      showToast({title: 'Копия удалена', description: result.message, variant: 'success'});
    } catch (error) {
      const message = handleApiError(error);
      logAction({action, module: MODULE, status: 'error', result: message});
      showToast({title: 'Копия не удалена', description: message, variant: 'error'});
    } finally {
      setBusy(false);
      setRemoving(null);
      onChanged();
    }
  };

  const latest = info.local[0];
  const freshRemote = info.remote?.[0];
  const quota = info.quota ? `${formatBytes(info.quota.freeBytes)} из ${formatBytes(info.quota.totalBytes)}` : null;
  const count = (files: BackupFile[]) => `${num(files.length)}${NBSP}${plural(files.length, 'копия', 'копии', 'копий')}`;
  const total = info.local.length + (info.remote?.length ?? 0);

  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-2">
      <div className="surface-card flex flex-col">
        <h2 className="section-title text-ink">Резервные копии</h2>
        {latest ? (
          <p className="mt-2 text-sm text-ink">
            Последняя — {formatWhen(latest.at)}, {formatBytes(latest.sizeBytes)}
          </p>
        ) : (
          <p className="mt-2 text-sm text-mute">На сервере копий нет.</p>
        )}

        {settings.layout === 'text' ? (
          <p className="mt-2 text-sm text-ink">
            На сервере {count(info.local)}
            {info.remote ? `, в облаке — ${count(info.remote)}` : ', о копиях в облаке данных нет'}
            {freshRemote ? `; свежая в облаке — ${formatWhen(freshRemote.at)}` : ''}.
            {quota ? ` В облаке свободно ${quota}.` : ''}
          </p>
        ) : (
          <dl className="mt-2 divide-y divide-rule text-sm">
            {(
              [
                ['На сервере', `${info.local.length}${NBSP}шт.`],
                ['В облаке', info.remote ? `${info.remote.length}${NBSP}шт.` : 'нет данных'],
                ['Свежая в облаке', freshRemote ? formatWhen(freshRemote.at) : '—'],
                ['Свободно в облаке', quota ?? '—'],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="text-mute">{label}</dt>
                <dd className="text-right font-medium tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        )}

        <Schedule canManage={info.canManage} />

        {total > 0 && (
          <button type="button" onClick={() => setShowFiles((value) => !value)} aria-expanded={showFiles} className="link-action mt-2 min-h-[44px] self-start text-sm">
            {showFiles ? 'скрыть файлы копий' : info.canManage ? 'показать файлы копий и удалить лишние' : 'показать файлы копий'}
          </button>
        )}
        {showFiles && (
          <>
            <FileList title="На сервере" files={info.local} canManage={info.canManage} onRemove={(file) => setRemoving({place: 'local', file})} />
            {info.remote && (
              <FileList title="В облаке" files={info.remote} canManage={info.canManage} onRemove={(file) => setRemoving({place: 'remote', file})} />
            )}
          </>
        )}

        {info.canRun && (
          <button type="button" onClick={onRun} className={`${buttonClass} mt-4 self-start`}>
            Сделать копию сейчас
          </button>
        )}
      </div>

      {info.canManage && <RestoreSection files={info.local} />}
      {info.canManage && <SettingsSection />}

      <ConfirmAction
        open={removing !== null}
        title={removing?.place === 'remote' ? 'Удалить копию из облака?' : 'Удалить копию с сервера?'}
        description={
          removing
            ? removing.place === 'remote'
              ? `${removing.file.name}, ${formatBytes(removing.file.sizeBytes)}. Файл попадёт в корзину Google Drive: 30 дней его можно вернуть, и всё это время он продолжает занимать место — пока корзину не очистят.`
              : `${removing.file.name}, ${formatBytes(removing.file.sizeBytes)}. Файл сотрётся с диска сервера сразу, вернуть его не получится. Копия в облаке, если она есть, останется.`
            : ''
        }
        confirmLabel={removing?.place === 'remote' ? 'Убрать в корзину Drive' : 'Удалить с сервера'}
        danger
        loading={busy}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
};
