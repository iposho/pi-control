import {randomBytes} from 'node:crypto';
import {chmodSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';

/** Группы адресов внешнего API. Каждую можно включить и выключить отдельно. */
export const GROUPS = [
  {
    id: 'climate',
    title: 'Климат',
    description: 'Температура, влажность, давление, пыль и CO₂ на балконе и в квартире. Ответ в том же виде, что у бота.',
    endpoints: ['GET /api/temperature', 'GET /api/temperature/chart', 'GET /api/weather', 'GET /api/weather/history'],
    defaultOn: true,
  },
  {
    id: 'tv',
    title: 'Телевизор',
    description: 'Включён ли телевизор и что на нём открыто.',
    endpoints: ['GET /api/tv'],
    defaultOn: true,
  },
  {
    id: 'camera',
    title: 'Камера',
    description: 'Расписание снимков и последний снимок. Только состояние, без самих файлов.',
    endpoints: ['GET /api/camera/status'],
    defaultOn: true,
  },
  {
    id: 'snapshots',
    title: 'Снимки камеры',
    description: 'Сами фотографии с камеры и команда «сделать снимок». С ключом их увидит любой, у кого он есть.',
    endpoints: ['GET /snapshots/latest.jpg', 'GET /snapshots/<имя>.jpg', 'POST /api/camera/snapshot'],
    defaultOn: false,
  },
  {
    id: 'performance',
    title: 'Нагрузка',
    description: 'Процессор, память, температура и их история.',
    endpoints: ['GET /api/performance/status', 'GET /api/performance/chart'],
    defaultOn: true,
  },
  {
    id: 'phone',
    title: 'Телефон',
    description: 'Заряд и состояние телефона.',
    endpoints: ['GET /api/phone/status', 'GET /api/phone/info'],
    defaultOn: false,
  },
  {
    id: 'kettle',
    title: 'Чайник',
    description: 'Температура воды, статус и стоит ли чайник на базе. Только чтение: включить снаружи нельзя.',
    endpoints: ['GET /api/kettle'],
    defaultOn: false,
  },
  {
    id: 'sockets',
    title: 'Розетки',
    description: 'Мощность и расход умных розеток с названиями комнат: по ним видно, что включено дома.',
    endpoints: ['GET /api/sockets'],
    defaultOn: false,
  },
  {
    id: 'devices',
    title: 'Статистика устройств',
    description: 'Сколько времени работали телевизоры, Xbox и чайник, когда включался свет и розетки — по дням.',
    endpoints: ['GET /api/devices/stats'],
    defaultOn: true,
  },
  {
    id: 'home',
    title: 'Сводка дома',
    description: 'Климат, энергия, розетки и устройства одним ответом.',
    endpoints: ['GET /api/home/summary'],
    defaultOn: true,
  },
  {
    id: 'voice',
    title: 'Голосовой ассистент',
    description: 'Статистика голосовых команд: что просили, что не распозналось, частые фразы и ответы.',
    endpoints: ['GET /api/voice/stats'],
    defaultOn: true,
  },
] as const;

export type GroupId = (typeof GROUPS)[number]['id'];
export type Enabled = Record<GroupId, boolean>;

export const isGroupId = (value: string): value is GroupId => GROUPS.some((group) => group.id === value);

export interface ExternalSettings {
  key: string;
  enabled: Enabled;
}

export interface ExternalStore {
  get(): ExternalSettings;
  setEnabled(patch: Partial<Enabled>): ExternalSettings;
  /** Выпускает новый ключ; прежний сразу перестаёт подходить. */
  renewKey(): ExternalSettings;
}

const newKey = () => randomBytes(24).toString('base64url');
const defaults = (): Enabled =>
  Object.fromEntries(GROUPS.map((group) => [group.id, group.defaultOn])) as Enabled;

/** Настройки внешнего API. Без файла (тесты) живут в памяти. */
export function createExternalStore(filePath: string | null): ExternalStore {
  let state: ExternalSettings = {key: newKey(), enabled: defaults()};
  let dirty = true;
  if (filePath) {
    try {
      const saved = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<ExternalSettings>;
      if (typeof saved.key === 'string' && saved.key.length >= 24) {
        state.key = saved.key;
        dirty = false;
      }
      for (const group of GROUPS) {
        const value = saved.enabled?.[group.id];
        if (typeof value === 'boolean') state.enabled[group.id] = value;
      }
    } catch {
      // Файла ещё нет: ключ создаётся при первом запуске.
    }
  }
  const save = () => {
    if (!filePath) return;
    mkdirSync(path.dirname(filePath), {recursive: true});
    writeFileSync(filePath, JSON.stringify(state, null, 2), {mode: 0o600});
    chmodSync(filePath, 0o600);
  };
  if (dirty) save();
  return {
    get: () => ({key: state.key, enabled: {...state.enabled}}),
    setEnabled(patch) {
      state = {...state, enabled: {...state.enabled, ...patch}};
      save();
      return this.get();
    },
    renewKey() {
      state = {...state, key: newKey()};
      save();
      return this.get();
    },
  };
}
