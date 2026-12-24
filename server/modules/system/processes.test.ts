import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, test} from 'node:test';
import {createApp} from '../../app.ts';
import type {Role} from '../../config.ts';
import {createJobStore} from '../../jobs.ts';
import {createHistorySampler} from './history.ts';
import {createSystemModule} from './index.ts';
import type {InfoRunner} from './inventory.ts';
import {buildPorts, parseDockerPorts, parseNeighbors, parseSs, readNeighbors, readPorts} from './lan.ts';
import {
  parseContainerId,
  parseContainerNames,
  parseCpuTotal,
  parseProcStat,
  processName,
  rankProcesses,
} from './processes.ts';

// Поля /proc/<pid>/stat после имени: utime и stime — 14-е и 15-е, rss — 24-е.
const stat = (pid: number, comm: string, utime: number, stime: number, rss: number) =>
  `${pid} (${comm}) S 1 ${pid} ${pid} 0 -1 4194560 100 0 0 0 ${utime} ${stime} 0 0 20 0 4 0 1000 123456789 ${rss} 18446744073709551615 1 1 0 0`;

describe('кто нагружает сервер', () => {
  test('строка stat: имя со скобками и пробелами', () => {
    assert.deepEqual(parseProcStat(stat(42, 'node /home/us', 300, 50, 2560)), {
      pid: 42, comm: 'node /home/us', ticks: 350, rssPages: 2560,
    });
    assert.equal(parseProcStat(stat(7, 'a) (b', 1, 2, 3))?.comm, 'a) (b');
    assert.equal(parseProcStat('мусор'), null);
    assert.equal(parseProcStat(null), null);
  });

  test('сумма тиков всех ядер', () => {
    assert.equal(parseCpuTotal('cpu  100 0 50 800 10 0 5 0 0 0\ncpu0 25 0 12 200 2 0 1 0 0 0\n'), 965);
    assert.equal(parseCpuTotal('intr 1 2 3'), null);
  });

  test('проценты считаются от всей машины, память — в мегабайтах', () => {
    const before = new Map([[1, 100], [2, 500], [3, 0]]);
    const after = [
      parseProcStat(stat(1, 'idle', 100, 0, 256))!,
      parseProcStat(stat(2, 'busy', 700, 44, 25600))!,
      parseProcStat(stat(3, 'small', 20, 0, 51200))!,
      // Появился между замерами: нагрузку сравнить не с чем.
      parseProcStat(stat(4, 'fresh', 900, 0, 512))!,
    ];
    // За время замера четыре ядра вместе прошли 400 тиков.
    const ranked = rankProcesses(before, after, 400, 4096, 2);
    assert.deepEqual(ranked.byCpu, [
      {pid: 2, comm: 'busy', cpuPercent: 61, memoryMb: 100},
      {pid: 3, comm: 'small', cpuPercent: 5, memoryMb: 200},
    ]);
    assert.deepEqual(ranked.byMemory.map((row) => row.comm), ['small', 'busy']);
    assert.deepEqual(rankProcesses(before, after, 0, 4096).byCpu, []);
  });

  test('имя процесса: скрипт вместо «node», аргументы наружу не уходят', () => {
    const cmd = (...args: string[]) => args.join('\0') + '\0';
    assert.equal(processName('node', cmd('/usr/bin/node', '--max-old-space-size=256', '/srv/apps/weather-bot/index.js', '--token=secret')), 'weather-bot');
    assert.equal(processName('node', cmd('node', '/srv/apps/panel/server/index.ts')), 'panel');
    assert.equal(processName('python3', cmd('/usr/bin/python3', '/opt/tools/sync_photos.py', '--password', 'hunter2')), 'sync_photos.py');
    assert.equal(processName('python3', cmd('python3', '-m', 'http.server', '8000')), 'http.server');
    // Код в аргументе — не имя.
    assert.equal(processName('bash', cmd('bash', '-c', 'curl -H "Authorization: secret" example.com')), 'bash');
    assert.equal(processName('node', cmd('node', '-e', 'console.log(1)')), 'node');
    // pm2 и демоны пишут заголовок одной строкой.
    assert.equal(processName('node /srv/apps', 'node /srv/apps/weather-bot/index.js'), 'weather-bot');
    assert.equal(processName('sshd', 'sshd: user@pts/0'), 'sshd');
    assert.equal(processName('dockerd', cmd('/usr/bin/dockerd', '-H', 'fd://')), 'dockerd');
    // Потоки ядра командной строки не имеют.
    assert.equal(processName('kworker/0:1', ''), 'kworker/0:1');
    assert.equal(processName('kswapd0', null), 'kswapd0');
  });

  test('контейнер по cgroup', () => {
    const id = 'ab12'.repeat(16);
    assert.equal(parseContainerId(`0::/system.slice/docker-${id}.scope\n`), id);
    assert.equal(parseContainerId(`12:memory:/docker/${id}\n`), id);
    assert.equal(parseContainerId('0::/init.scope\n'), null);
    assert.equal(parseContainerNames(`${id}\tmqtt\n\n`).get(id), 'mqtt');
  });
});

const SS =
  'udp   UNCONN 0      0            0.0.0.0:5353       0.0.0.0:*\n' +
  'udp   UNCONN 0      0                  *:5353             *:*\n' +
  'tcp   LISTEN 0      4096       127.0.0.1:10300      0.0.0.0:*\n' +
  'tcp   LISTEN 0      4096         0.0.0.0:8443       0.0.0.0:*\n' +
  'tcp   LISTEN 0      4096            [::]:8443          [::]:*\n' +
  'tcp   LISTEN 0      128          0.0.0.0:22         0.0.0.0:*\n' +
  'tcp   LISTEN 0      511        192.0.2.10:5050      0.0.0.0:*    users:(("node /srv/apps",pid=1700,fd=22))\n' +
  'tcp   LISTEN 0      4096   127.0.0.53%lo:53         0.0.0.0:*\n' +
  'tcp   LISTEN 0      4096           [::1]:631           [::]:*    users:(("cupsd",pid=900,fd=7))\n';

const DOCKER_PS =
  'gateway\t8001-8002/tcp, 0.0.0.0:8443->8443/tcp, [::]:8443->8443/tcp\n' +
  'speech\t127.0.0.1:10300->10300/tcp\n' +
  'range\t0.0.0.0:7000-7002->7000-7002/udp\n' +
  'quiet\t\n';

describe('открытые порты', () => {
  test('строки ss', () => {
    const sockets = parseSs(SS);
    assert.equal(sockets.length, 9);
    assert.deepEqual(sockets[6], {protocol: 'tcp', address: '192.0.2.10', port: 5050, process: 'node', pid: 1700});
    assert.deepEqual(sockets[7], {protocol: 'tcp', address: '127.0.0.53', port: 53, process: null, pid: null});
    assert.equal(sockets[8].address, '::1');
    assert.deepEqual(parseSs(null), []);
  });

  test('проброшенные порты контейнеров', () => {
    const docker = parseDockerPorts(DOCKER_PS);
    assert.equal(docker.get('tcp:8443'), 'gateway');
    assert.equal(docker.get('tcp:10300'), 'speech');
    assert.equal(docker.get('udp:7001'), 'range');
    // Порт контейнера, не выведенный наружу, в список не попадает.
    assert.equal(docker.has('tcp:8001'), false);
  });

  test('один порт — одна строка, открытые для сети первыми', () => {
    const ports = buildPorts(parseSs(SS), parseDockerPorts(DOCKER_PS), new Map([[1700, 'panel']]));
    assert.deepEqual(ports, [
      {protocol: 'tcp', port: 22, scope: 'network', process: null, container: null},
      {protocol: 'tcp', port: 5050, scope: 'network', process: 'panel', container: null},
      {protocol: 'tcp', port: 8443, scope: 'network', process: null, container: 'gateway'},
      {protocol: 'udp', port: 5353, scope: 'network', process: null, container: null},
      {protocol: 'tcp', port: 53, scope: 'local', process: null, container: null},
      {protocol: 'tcp', port: 631, scope: 'local', process: 'cupsd', container: null},
      {protocol: 'tcp', port: 10300, scope: 'local', process: null, container: 'speech'},
    ]);
  });

  test('команды недоступны — пустой список, а не ошибка', async () => {
    assert.deepEqual(await readPorts(async () => null, async () => null), []);
  });
});

const NEIGH =
  '192.0.2.136 dev eth0 lladdr 02:00:00:00:00:01 STALE\n' +
  '172.18.0.4 dev br-0123456789ab lladdr 02:00:00:00:00:02 REACHABLE\n' +
  '192.0.2.1 dev eth0 lladdr 02:00:00:00:00:03 REACHABLE\n' +
  '198.51.100.1 dev wlan0 FAILED\n' +
  '192.0.2.20 dev eth0 lladdr 02:00:00:00:00:04 DELAY\n' +
  '192.0.2.7 dev eth0 lladdr 02:00:00:00:00:05 REACHABLE\n' +
  '172.17.0.3 dev docker0 lladdr 02:00:00:00:00:06 REACHABLE\n';

describe('устройства в сети', () => {
  test('таблица соседей: без мостов Docker и без тех, кто не ответил', () => {
    assert.deepEqual(parseNeighbors(NEIGH), [
      {address: '192.0.2.136', state: 'recent', mac: '02:00:00:00:00:01'},
      {address: '192.0.2.1', state: 'reachable', mac: '02:00:00:00:00:03'},
      {address: '192.0.2.20', state: 'recent', mac: '02:00:00:00:00:04'},
      {address: '192.0.2.7', state: 'reachable', mac: '02:00:00:00:00:05'},
    ]);
    assert.deepEqual(parseNeighbors(null), []);
  });

  test('имена, роутер, порядок', async () => {
    const calls: string[] = [];
    const run: InfoRunner = async (command, args, timeoutMs) => {
      calls.push([command, ...args].join(' '));
      // Ни одна команда не ждёт дольше пяти секунд.
      assert.ok(timeoutMs !== undefined && timeoutMs <= 5000);
      if (command === 'ip' && args.includes('neigh')) return NEIGH;
      if (command === 'ip') return 'default via 192.0.2.1 dev eth0 proto dhcp src 192.0.2.10 metric 100\n';
      if (command === 'getent' && args[1] === '192.0.2.7') return '192.0.2.7       printer.example.com\n';
      return null;
    };
    assert.deepEqual(await readNeighbors(run), [
      {address: '192.0.2.1', state: 'reachable', mac: '02:00:00:00:00:03', name: null, isGateway: true},
      {address: '192.0.2.7', state: 'reachable', mac: '02:00:00:00:00:05', name: 'printer.example.com', isGateway: false},
      {address: '192.0.2.20', state: 'recent', mac: '02:00:00:00:00:04', name: null, isGateway: false},
      {address: '192.0.2.136', state: 'recent', mac: '02:00:00:00:00:01', name: null, isGateway: false},
    ]);
    assert.ok(!calls.some((call) => /nmap|arp-scan/.test(call)));
  });
});

describe('маршруты', () => {
  test('процессы, порты и соседи читает любой вошедший', async () => {
    const roles = new Map<string, Role>([['admin@b.test', 'admin']]);
    const info: InfoRunner = async (command, args) => {
      if (command === 'ss') return SS;
      if (command === 'docker') return DOCKER_PS;
      if (command === 'ip' && args.includes('neigh')) return NEIGH;
      return null;
    };
    const app = createApp({
      verifier: async (token) => (token === 'admin' ? {id: token, email: 'admin@b.test'} : null),
      gateway: {signIn: async () => null, refresh: async () => null, signOut: async () => {}},
      roles,
      modules: [
        createSystemModule({
          jobs: createJobStore(null),
          sampler: createHistorySampler({read: async () => ({cpu: 12, temp: 50.5})}),
          info,
          processes: async () => ({
            byCpu: [{name: 'weather-bot', container: null, cpuPercent: 61, memoryMb: 100, count: 1}],
            byMemory: [],
          }),
          processName: async (pid) => (pid === 1700 ? 'panel' : null),
        }),
      ],
      staticDir: null,
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/system`;
    const get = (url: string, token = 'admin') => fetch(`${base}${url}`, {headers: {authorization: `Bearer ${token}`}});
    try {
      const processes = await (await get('/processes')).json();
      assert.equal(processes.byCpu[0].name, 'weather-bot');
      const ports = await (await get('/ports')).json();
      assert.equal(ports.length, 7);
      assert.equal(ports[1].process, 'panel');
      const neighbors = await (await get('/neighbors')).json();
      assert.equal(neighbors.length, 4);
      assert.ok(!JSON.stringify(neighbors).includes('02:00'));
      for (const url of ['/processes', '/ports', '/neighbors']) {
        assert.equal((await get(url, 'nobody')).status, 401, url);
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
