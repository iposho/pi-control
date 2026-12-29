/** Инструменты помощника для статистики устройств, голосовых команд и розеток. */
import type {DeviceStats, SocketsSummary, VoiceStats} from '../../../src/api/client.ts';
import type {AssistantTool} from './tools.ts';

export const STATS_PROMPT = `

Есть инструменты статистики: device_stats — сколько времени работали телевизоры, Xbox и чайник и когда включался свет; voice_stats — голосовые команды, частые фразы и что не распозналось; sockets_energy — расход розеток по дням, средний расход и аномалии холодильника. Используй их, когда спрашивают про расход, время работы или качество голосового управления; числа пересказывай словами и не выдумывай.`;

const clampDays = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) return 7;
  return Math.min(90, Math.max(1, Math.round(parsed)));
};

const minutes = (seconds: number) => Math.round(seconds / 60);

export function createStatsTools(options: {
  deviceStats?: (days: number) => DeviceStats;
  voice?: (days: number) => VoiceStats;
  sockets?: () => SocketsSummary | null;
}): AssistantTool[] {
  const tools: AssistantTool[] = [];
  if (options.deviceStats) {
    const read = options.deviceStats;
    tools.push({
      name: 'device_stats',
      description: 'Статистика устройств за несколько дней: время работы телевизоров и Xbox, кипячения и нагрев чайника, включения света и розеток.',
      properties: {days: {type: 'integer', description: 'Сколько дней, от 1 до 90. По умолчанию 7'}},
      required: [],
      action: false,
      describe: () => '',
      async run(input) {
        const days = clampDays(input.days);
        const stats = read(days);
        if (!stats.available) return 'Статистика устройств пока недоступна: Home Assistant не отвечал при замерах.';
        return JSON.stringify({
          days,
          tvMinutes: minutes(stats.totals.tv.seconds),
          tvActivations: stats.totals.tv.activations,
          secondTvMinutes: minutes(stats.totals.secondTv.seconds),
          secondTvActivations: stats.totals.secondTv.activations,
          xboxMinutes: minutes(stats.totals.xbox.seconds),
          xboxActivations: stats.totals.xbox.activations,
          kettleBoils: stats.totals.kettle.boils,
          kettleHeatingMinutes: minutes(stats.totals.kettle.heatingSeconds),
          kettleWarmMinutes: minutes(stats.totals.kettle.warmSeconds),
          lights: stats.totals.lights.map((item) => ({name: item.name, minutes: minutes(item.seconds), activations: item.activations})),
          switches: stats.totals.switches.map((item) => ({name: item.name, minutes: minutes(item.seconds), activations: item.activations})),
          lastSampleAt: stats.lastSampleAt,
        });
      },
    });
  }
  if (options.voice) {
    const read = options.voice;
    tools.push({
      name: 'voice_stats',
      description: 'Статистика голосового ассистента: сколько было команд, доля успешных, частые фразы, что не распозналось и последние неудачные попытки.',
      properties: {days: {type: 'integer', description: 'Сколько дней, от 1 до 90. По умолчанию 7'}},
      required: [],
      action: false,
      describe: () => '',
      async run(input) {
        const days = clampDays(input.days);
        const stats = read(days);
        if (!stats.available && stats.totals.attempts === 0) return 'Статистика голоса пока недоступна: логов спутника нет.';
        return JSON.stringify({
          days,
          attempts: stats.totals.attempts,
          commands: stats.totals.commands,
          successful: stats.totals.successful,
          failed: stats.totals.failed,
          noText: stats.totals.noText,
          topPhrases: stats.topPhrases.slice(0, 10),
          recentFailed: stats.recentFailed.slice(0, 10).map((event) => ({at: event.at, text: event.text, error: event.error, response: event.response})),
        });
      },
    });
  }
  if (options.sockets) {
    const read = options.sockets;
    tools.push({
      name: 'sockets_energy',
      description: 'Расход умных розеток из Home Assistant: мощность сейчас, кВт·ч за сегодня, месяц и последние семь дней, средний суточный расход и аномалии (например, холодильника).',
      properties: {},
      required: [],
      action: false,
      describe: () => '',
      async run() {
        const summary = read();
        if (!summary || !summary.available) return 'Данные розеток недоступны: Home Assistant не подключён или не отвечает.';
        return JSON.stringify({
          currency: summary.currency,
          sockets: summary.sockets.map((socket) => ({
            name: socket.name,
            on: socket.on,
            watts: socket.watts,
            todayKwh: socket.today.kwh,
            monthKwh: socket.month.kwh,
            week: socket.week.map((day) => ({date: day.date, kwh: day.kwh})),
            averageKwh: socket.averageKwh,
            anomaly: socket.anomaly,
          })),
        });
      },
    });
  }
  return tools;
}
