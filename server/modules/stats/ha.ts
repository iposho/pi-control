import type {HomeAssistantConfig} from '../devices/homeassistant.ts';
import type {HomeStates, HomeStatesReader, UsageReading} from './devices.ts';

type Raw = {entity_id?: unknown; state?: unknown; attributes?: Record<string, unknown>};

const TECHNICAL = /(xiaomi|raspberry|child_lock)/;
const nameOf = (raw: Raw, id: string): string => {
  const value = raw.attributes?.friendly_name;
  return typeof value === 'string' && value.trim() ? value.replace(/\u00a0/g, ' ').trim().slice(0, 80) : id;
};

/** Лампы и видимые переключатели из ответа /api/states; технические сущности пропускаются. */
export function toHomeStates(list: Raw[]): HomeStates {
  const lights: UsageReading[] = [];
  const switches: UsageReading[] = [];
  for (const raw of list) {
    const id = typeof raw.entity_id === 'string' ? raw.entity_id : '';
    if (!id) continue;
    const domain = id.split('.')[0];
    const state = typeof raw.state === 'string' ? raw.state : '';
    const on = state === 'on';
    if (domain === 'light') {
      lights.push({id, name: nameOf(raw, id), on});
    } else if (domain === 'switch' && !TECHNICAL.test(id)) {
      // Выключение/недоступность — не «включено»; состояние unknown тоже считаем выключенным.
      switches.push({id, name: nameOf(raw, id), on});
    }
  }
  const byName = (a: UsageReading, b: UsageReading) => a.name.localeCompare(b.name, 'ru');
  return {lights: lights.sort(byName), switches: switches.sort(byName)};
}

export function createHomeStatesReader(config: HomeAssistantConfig, fetchImpl: typeof fetch = fetch): HomeStatesReader {
  return async () => {
    const response = await fetchImpl(`${config.url}/api/states`, {
      headers: {authorization: `Bearer ${config.token}`, accept: 'application/json'},
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) throw new Error(`ответ ${response.status}`);
    const body: unknown = await response.json();
    return toHomeStates(Array.isArray(body) ? (body as Raw[]) : []);
  };
}
