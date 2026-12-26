import {execFile} from 'node:child_process';
import {isLoginCritical} from '../docker/index.ts';
import {cleanSteps, isCleanMode} from '../system/actions.ts';

export type Exec = (command: string, args: string[], timeoutMs: number) => Promise<{ok: boolean; out: string}>;

export const realExec: Exec = (command, args, timeoutMs) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      {timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: {...process.env, LC_ALL: 'C', DEBIAN_FRONTEND: 'noninteractive'}},
      (error, stdout, stderr) => resolve({ok: !error, out: `${stdout}${stderr}`.trim() || (error ? error.message : '')})
    );
  });

type Input = Record<string, unknown>;

export interface AssistantTool {
  name: string;
  description: string;
  properties: Record<string, {type: string; description: string; enum?: string[]}>;
  required: string[];
  /** Действие меняет систему: выполняется только после подтверждения человеком. */
  action: boolean;
  /** Подтвердить может только суперпользователь. */
  superuserOnly?: boolean;
  /** Действие безобидно и обратимо: выполняется сразу, без кнопки, но остаётся карточкой в разговоре. */
  immediate?(input: Input): boolean;
  /** Что именно будет сделано — человеку, перед подтверждением. null — входные данные не годятся. */
  describe(input: Input): string | null | Promise<string | null>;
  run(input: Input, exec: Exec): Promise<string>;
}

const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.@:+-]{0,99}$/;
const PACKAGE = /^[a-z0-9][a-z0-9+.-]{1,80}$/;
const name = (value: unknown, pattern = NAME) =>
  typeof value === 'string' && pattern.test(value) ? value : null;
const lines = (value: unknown) =>
  String(Math.min(200, Math.max(1, Number.isInteger(value) ? (value as number) : 50)));

/** Модели отдаётся хвост вывода: там итог команды. */
const tail = (text: string, limit = 6000) =>
  text.length > limit ? `…(начало вывода опущено)\n${text.slice(-limit)}` : text || '(пустой вывод)';

const result = async (exec: Exec, command: string, args: string[], timeoutMs = 20_000) => {
  const {ok, out} = await exec(command, args, timeoutMs);
  return `${ok ? '' : 'Команда завершилась с ошибкой.\n'}${tail(out)}`;
};

// Без этих пакетов сервер или вход в приложение перестанут работать.
const PROTECTED = /^(sudo|systemd.*|openssh-.*|docker.*|containerd.*|nodejs|cloudflared|tailscale.*|libc6|apt|dpkg|raspberrypi-.*|linux-image.*|network-manager|dhcpcd.*)$/;

const read = (
  tool: Omit<AssistantTool, 'action' | 'describe' | 'properties' | 'required'> &
    Partial<Pick<AssistantTool, 'properties' | 'required'>>
): AssistantTool => ({properties: {}, required: [], ...tool, action: false, describe: () => ''});

export const TOOLS: AssistantTool[] = [
  read({
    name: 'system_status',
    description: 'Время работы, загрузка, память, температура процессора и место на диске Raspberry Pi.',
    async run(_input, exec) {
      const parts = await Promise.all([
        exec('uptime', [], 5000),
        exec('free', ['-m'], 5000),
        exec('vcgencmd', ['measure_temp'], 5000),
        exec('df', ['-h', '/', '/boot/firmware'], 5000),
      ]);
      return tail(parts.map((part) => part.out).join('\n\n'));
    },
  }),
  read({
    name: 'list_containers',
    description: 'Все контейнеры Docker с состоянием, образом и временем работы.',
    run: (_input, exec) =>
      result(exec, 'docker', ['ps', '-a', '--format', '{{.Names}}\t{{.State}}\t{{.Status}}\t{{.Image}}']),
  }),
  read({
    name: 'container_logs',
    description: 'Последние строки журнала контейнера Docker.',
    properties: {
      name: {type: 'string', description: 'Имя контейнера'},
      lines: {type: 'integer', description: 'Сколько строк, до 200. По умолчанию 50'},
    },
    required: ['name'],
    async run(input, exec) {
      const target = name(input.name);
      if (!target) return 'Недопустимое имя контейнера.';
      return result(exec, 'docker', ['logs', '--tail', lines(input.lines), target]);
    },
  }),
  read({
    name: 'docker_disk_usage',
    description: 'Сколько места занимают образы, контейнеры, тома и кэш сборки Docker; список образов.',
    async run(_input, exec) {
      const [df, images] = await Promise.all([
        exec('docker', ['system', 'df'], 20_000),
        exec('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}\t{{.ID}}\t{{.Size}}'], 20_000),
      ]);
      return tail(`${df.out}\n\n${images.out}`);
    },
  }),
  read({
    name: 'service_status',
    description: 'Состояние службы systemd и последние строки её журнала.',
    properties: {name: {type: 'string', description: 'Имя службы, например raspotify'}},
    required: ['name'],
    async run(input, exec) {
      const target = name(input.name);
      if (!target) return 'Недопустимое имя службы.';
      return result(exec, 'systemctl', ['status', '--no-pager', '-n', '30', target]);
    },
  }),
  read({
    name: 'failed_services',
    description: 'Службы systemd, которые завершились с ошибкой.',
    run: (_input, exec) => result(exec, 'systemctl', ['--failed', '--no-pager', '--plain']),
  }),
  read({
    name: 'package_info',
    description: 'Установлен ли пакет apt, какая версия стоит и какая доступна.',
    properties: {name: {type: 'string', description: 'Имя пакета apt'}},
    required: ['name'],
    async run(input, exec) {
      const target = name(input.name, PACKAGE);
      if (!target) return 'Недопустимое имя пакета.';
      return result(exec, 'apt-cache', ['policy', target]);
    },
  }),
  read({
    name: 'search_installed_packages',
    description: 'Поиск среди установленных пакетов apt по части имени.',
    properties: {query: {type: 'string', description: 'Часть имени пакета'}},
    required: ['query'],
    async run(input, exec) {
      const query = name(input.query, PACKAGE);
      if (!query) return 'Недопустимый запрос.';
      const {out} = await exec('dpkg-query', ['-W', '-f', '${Package}\t${Version}\t${Installed-Size}\n'], 20_000);
      const found = out.split('\n').filter((line) => line.split('\t')[0].includes(query));
      return found.length ? tail(found.slice(0, 80).join('\n')) : 'Ничего не найдено.';
    },
  }),
  read({
    name: 'list_upgradable',
    description: 'Пакеты apt, для которых есть обновления (по уже загруженным спискам).',
    run: (_input, exec) => result(exec, 'apt', ['list', '--upgradable'], 30_000),
  }),
  read({
    name: 'largest_directories',
    description: 'Размеры вложенных папок одного уровня в домашней папке, /var или /opt.',
    properties: {path: {type: 'string', description: 'Абсолютный путь внутри /home/posho, /var или /opt'}},
    required: ['path'],
    async run(input, exec) {
      const target = typeof input.path === 'string' ? input.path : '';
      if (!/^\/(home\/posho|var|opt)(\/[\w.@+-]+)*$/.test(target) || target.includes('..')) {
        return 'Путь должен быть внутри /home/posho, /var или /opt.';
      }
      const {out} = await exec('du', ['-x', '-d', '1', '-m', target], 60_000);
      const rows = out
        .split('\n')
        .filter((line) => /^\d+\t/.test(line))
        .sort((a, b) => Number(b.split('\t')[0]) - Number(a.split('\t')[0]))
        .slice(0, 25);
      return rows.length ? `Мегабайты\tПапка\n${rows.join('\n')}` : tail(out);
    },
  }),
  read({
    name: 'network_info',
    description: 'Сетевые интерфейсы, адреса и маршрут по умолчанию.',
    async run(_input, exec) {
      const [addr, route] = await Promise.all([
        exec('ip', ['-br', 'addr'], 5000),
        exec('ip', ['route', 'show', 'default'], 5000),
      ]);
      const physical = addr.out.split('\n').filter((line) => !/^(veth|br-|docker)/.test(line));
      return tail(`${physical.join('\n')}\n\n${route.out}`);
    },
  }),

  {
    name: 'container_action',
    description: 'Запустить, остановить или перезапустить контейнер Docker. Требует подтверждения человеком.',
    properties: {
      name: {type: 'string', description: 'Имя контейнера'},
      action: {type: 'string', description: 'Что сделать', enum: ['start', 'stop', 'restart']},
    },
    required: ['name', 'action'],
    action: true,
    describe(input) {
      const target = name(input.name);
      const verb = {start: 'Запустить', stop: 'Остановить', restart: 'Перезапустить'}[String(input.action)];
      if (!target || !verb) return null;
      // Без этих контейнеров в приложение нельзя войти.
      if (isLoginCritical(target) && input.action === 'stop') return null;
      return `${verb} контейнер ${target}`;
    },
    run: (input, exec) => result(exec, 'docker', [String(input.action), String(input.name)], 60_000),
  },
  {
    name: 'remove_container',
    description: 'Удалить остановленный контейнер Docker (его данные в томах остаются). Требует подтверждения.',
    properties: {name: {type: 'string', description: 'Имя контейнера'}},
    required: ['name'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const target = name(input.name);
      return target && !isLoginCritical(target) ? `Удалить остановленный контейнер ${target}` : null;
    },
    run: (input, exec) => result(exec, 'docker', ['rm', String(input.name)], 60_000),
  },
  {
    name: 'remove_image',
    description: 'Удалить образ Docker, который не используется контейнерами. Требует подтверждения.',
    properties: {image: {type: 'string', description: 'Имя образа с тегом или его идентификатор'}},
    required: ['image'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const target = name(input.image, /^[a-zA-Z0-9][a-zA-Z0-9_.@:/+-]{0,199}$/);
      return target ? `Удалить образ Docker ${target}` : null;
    },
    run: (input, exec) => result(exec, 'docker', ['image', 'rm', String(input.image)], 60_000),
  },
  {
    name: 'install_package',
    description: 'Установить пакет apt. Требует подтверждения человеком.',
    properties: {name: {type: 'string', description: 'Имя пакета apt'}},
    required: ['name'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const target = name(input.name, PACKAGE);
      return target ? `Установить пакет ${target}` : null;
    },
    run: (input, exec) =>
      result(exec, 'sudo', ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'install', '-y', '--no-install-recommends', String(input.name)], 15 * 60_000),
  },
  {
    name: 'remove_package',
    description: 'Удалить пакет apt (настройки пакета остаются). Требует подтверждения человеком.',
    properties: {name: {type: 'string', description: 'Имя пакета apt'}},
    required: ['name'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const target = name(input.name, PACKAGE);
      return target && !PROTECTED.test(target) ? `Удалить пакет ${target}` : null;
    },
    run: (input, exec) =>
      result(exec, 'sudo', ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', 'remove', '-y', String(input.name)], 15 * 60_000),
  },
  {
    name: 'restart_service',
    description: 'Перезапустить службу systemd. Требует подтверждения человеком.',
    properties: {name: {type: 'string', description: 'Имя службы'}},
    required: ['name'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const target = name(input.name);
      return target ? `Перезапустить службу ${target}` : null;
    },
    run: (input, exec) => result(exec, 'sudo', ['-n', 'systemctl', 'restart', String(input.name)], 60_000),
  },
  {
    name: 'clean_disk',
    description:
      'Очистить диск. quick — кэш apt и старые журналы; docker — неиспользуемые образы без тега и кэш сборки; deep — всё это, ненужные пакеты и все неиспользуемые образы. Требует подтверждения.',
    properties: {mode: {type: 'string', description: 'Вариант очистки', enum: ['quick', 'docker', 'deep']}},
    required: ['mode'],
    action: true,
    superuserOnly: true,
    describe(input) {
      const titles = {quick: 'Быстрая очистка диска', docker: 'Очистка Docker', deep: 'Глубокая очистка диска'};
      return isCleanMode(input.mode) ? titles[input.mode] : null;
    },
    async run(input, exec) {
      if (!isCleanMode(input.mode)) return 'Неизвестный вариант очистки.';
      const report: string[] = [];
      for (const step of cleanSteps(input.mode)) {
        const {ok, out} = await exec(step.command[0], step.command[1], step.timeoutMs);
        report.push(`${step.message} ${ok ? 'Готово.' : 'Ошибка.'}\n${tail(out, 600)}`);
      }
      return report.join('\n\n');
    },
  },
  {
    name: 'system_update',
    description: 'Обновить списки пакетов и установить обновления системы. Может занять много минут. Требует подтверждения.',
    properties: {},
    required: [],
    action: true,
    superuserOnly: true,
    describe: () => 'Установить обновления системы',
    async run(_input, exec) {
      const update = await exec('sudo', ['-n', 'apt-get', 'update'], 10 * 60_000);
      if (!update.ok) return `Не удалось обновить списки пакетов.\n${tail(update.out, 1500)}`;
      return result(exec, 'sudo', ['-n', 'env', 'DEBIAN_FRONTEND=noninteractive', 'apt-get', '-y', '-o', 'Dpkg::Options::=--force-confold', 'upgrade'], 40 * 60_000);
    },
  },
  {
    name: 'reboot',
    description: 'Перезагрузить Raspberry Pi. Приложение будет недоступно около минуты. Требует подтверждения.',
    properties: {},
    required: [],
    action: true,
    superuserOnly: true,
    describe: () => 'Перезагрузить Raspberry Pi',
    async run(_input, exec) {
      // Ответ должен успеть уйти человеку до того, как сервер выключится.
      setTimeout(() => void exec('sudo', ['-n', 'systemctl', 'reboot'], 30_000), 5000).unref();
      return 'Перезагрузка начнётся через несколько секунд.';
    },
  },
];
