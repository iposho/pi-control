import type {KettleSettings, KettleState} from '../../../src/api/client.ts';
import type {HomeAssistantConfig} from '../devices/homeassistant.ts';

/** Имена сущностей чайника Xiaomi (интеграция xiaomi_home) без общей приставки. */
const IDS = {
  lifted: ['binary_sensor', 'kettle_lifting_p_3_7'],
  status: ['sensor', 'status_p_2_1'],
  temperature: ['sensor', 'temperature_p_2_3'],
  target: ['number', 'target_temperature_p_2_4'],
  keepTemperature: ['number', 'keep_warm_temperature_p_2_6'],
  keepMinutes: ['number', 'keep_warm_time_p_3_1'],
  autoKeepWarm: ['switch', 'auto_keep_warm_p_2_5'],
  on: ['switch', 'on_p_2_7'],
  stop: ['button', 'stop_work_a_3_1'],
  boiled: ['event', 'boiling_complete_e_3_6'],
  warmStarted: ['event', 'start_keep_warm_e_3_5'],
} as const;

export interface Kettle {
  state(): Promise<KettleState>;
  boil(settings: KettleSettings): Promise<void>;
  keepWarm(settings: KettleSettings): Promise<void>;
  stop(): Promise<void>;
  /** Когда вода в последний раз была готова (вскипела или дошла до тепла); null — неизвестно. */
  readyAt(): Promise<string | null>;
}

/** Ошибка, которую можно показать человеку. */
export class KettleError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type Raw = {entity_id?: unknown; state?: unknown};

export function createKettle(
  config: HomeAssistantConfig,
  fetchImpl: typeof fetch = fetch,
  pause: () => Promise<unknown> = () => new Promise((resolve) => setTimeout(resolve, 1_500))
): Kettle {
  const call = async (path: string, body?: unknown): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetchImpl(`${config.url}/api/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {authorization: `Bearer ${config.token}`, 'content-type': 'application/json'},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new KettleError(502, 'Home Assistant не отвечает');
    }
    if (!response.ok) throw new KettleError(502, `Home Assistant ответил ${response.status}`);
    return response.json();
  };

  const read = async () => {
    const list = (await call('states')) as Raw[];
    const marker = `_${IDS.lifted[1]}`;
    const found = list.map((item) => String(item.entity_id)).find((id) => id.startsWith('binary_sensor.') && id.endsWith(marker));
    if (!found) throw new KettleError(404, 'Чайник в Home Assistant не найден');
    const prefix = found.slice('binary_sensor.'.length, -marker.length);
    const byId = new Map(list.map((item) => [String(item.entity_id), item]));
    const id = (key: keyof typeof IDS) => `${IDS[key][0]}.${prefix}_${IDS[key][1]}`;
    const value = (key: keyof typeof IDS): string | null => {
      const state = byId.get(id(key))?.state;
      return typeof state === 'string' && state !== 'unavailable' && state !== 'unknown' && state !== '' ? state : null;
    };
    return {id, value};
  };

  const service = (domain: string, name: string, entity: string, data: Record<string, unknown> = {}) =>
    call(`services/${domain}/${name}`, {entity_id: entity, ...data});

  /** Проверяет, что чайник на базе, задаёт параметры и только потом включает нагрев. */
  const heat = async (target: number, warm: KettleSettings | null) => {
    const {id, value} = await read();
    if (value('status') === null) throw new KettleError(409, 'Чайник не на связи');
    if (value('lifted') === 'on') throw new KettleError(409, 'Чайник снят с базы');
    // Повтор той же температуры чайник может не заметить: сначала задаём соседнюю.
    if (number(value('target')) === target) {
      await service('number', 'set_value', id('target'), {value: target > 40 ? target - 1 : target + 1});
      await pause();
    }
    await service('number', 'set_value', id('target'), {value: target});
    if (warm) {
      await service('number', 'set_value', id('keepTemperature'), {value: warm.warmTemperature});
      await service('number', 'set_value', id('keepMinutes'), {value: warm.warmMinutes});
    }
    await service('switch', warm ? 'turn_on' : 'turn_off', id('autoKeepWarm'));
    // Чайнику нужно время принять параметры: так же делает голосовая команда.
    await pause();
    await service('switch', 'turn_on', id('on'));
  };

  const number = (text: string | null) => (text !== null && Number.isFinite(Number(text)) ? Number(text) : null);

  return {
    async state() {
      const {value} = await read();
      return {
        online: value('status') !== null,
        status: value('status'),
        temperature: number(value('temperature')),
        lifted: value('lifted') === 'on',
      };
    },
    boil: (settings) => heat(settings.boilTemperature, null),
    keepWarm: (settings) => heat(settings.warmTemperature, settings),
    async stop() {
      const {id} = await read();
      await service('button', 'press', id('stop'));
    },
    async readyAt() {
      const {value} = await read();
      const times = [value('boiled'), value('warmStarted')].filter((time): time is string => !Number.isNaN(Date.parse(time ?? '')));
      return times.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) ?? null;
    },
  };
}
