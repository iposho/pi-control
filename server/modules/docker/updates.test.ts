import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {DockerRunner} from './containers.ts';
import {DockerError} from './containers.ts';
import {buildFacts, checkUpdates, describeUpdate, isPinnedTag, keepKnown, parseRemote, releasesUrl, rollbackTag, updateTask, waitHealthy} from './updates.ts';
import type {ContainerFacts} from './updates.ts';

const compose = {
  'com.docker.compose.project': 'kuma',
  'com.docker.compose.service': 'uptime-kuma',
  'com.docker.compose.project.working_dir': '/srv/kuma',
  'com.docker.compose.project.config_files': '/srv/kuma/compose.yaml,/srv/kuma/override.yaml',
};
const CONTAINERS = JSON.stringify([
  {Name: '/uptime-kuma', Image: 'sha256:aaa', Config: {Image: 'louislam/uptime-kuma:2', Labels: compose}},
  {Name: '/portainer', Image: 'sha256:bbb', Config: {Image: 'portainer/portainer-ce:2.27.9', Labels: {}}},
  {Name: '/wyoming', Image: 'sha256:ccc', Config: {Image: 'wyoming-groq:local', Labels: compose}},
  {Name: '/supabase-db', Image: 'sha256:ddd', Config: {Image: 'supabase/postgres:17', Labels: compose}},
]);
const IMAGES = JSON.stringify([
  {Id: 'sha256:aaa', RepoDigests: ['louislam/uptime-kuma@sha256:old'], Created: '2026-12-01T06:00:00Z', Config: {Labels: {'org.opencontainers.image.source': 'https://github.com/louislam/uptime-kuma'}}},
  {Id: 'sha256:bbb', RepoDigests: ['portainer/portainer-ce@sha256:same'], Created: '2026-10-01T00:00:00Z', Config: {Labels: {}}},
  {Id: 'sha256:ccc', RepoDigests: [], Created: '2026-11-01T00:00:00Z', Config: {}},
  {Id: 'sha256:ddd', RepoDigests: ['supabase/postgres@sha256:old'], Created: '2026-11-01T00:00:00Z', Config: {}},
]);
const remote = (digest: string, version?: string) =>
  `"sha256:${digest}"\n${JSON.stringify({'linux/amd64': {created: 'x'}, 'linux/arm64': {created: '2026-12-20T00:00:00Z', config: {Labels: version ? {'org.opencontainers.image.version': version} : {}}}})}`;

test('сведения о контейнерах, ответ реестра, метки и ссылка на изменения', () => {
  const facts = buildFacts(CONTAINERS, IMAGES);
  assert.deepEqual(facts[0].compose, {project: 'kuma', service: 'uptime-kuma', workingDir: '/srv/kuma', files: ['/srv/kuma/compose.yaml', '/srv/kuma/override.yaml']});
  assert.equal(facts[1].compose, null);
  assert.deepEqual(parseRemote(remote('new', '2.1.0'), 'linux/arm64'), {digest: 'sha256:new', created: '2026-12-20T00:00:00Z', version: '2.1.0', source: null});
  assert.equal(parseRemote('ERROR', 'linux/arm64'), null);
  assert.equal(parseRemote('"nope"\n{}', 'linux/arm64'), null);
  assert.deepEqual([isPinnedTag('kong/kong:3.9.5'), isPinnedTag('a/b:v2.199.0'), isPinnedTag('louislam/uptime-kuma:2'), isPinnedTag('x/y'), isPinnedTag('host:5000/x:latest')], [true, true, false, false, false]);
  assert.equal(releasesUrl('https://github.com/louislam/uptime-kuma.git'), 'https://github.com/louislam/uptime-kuma/releases');
  assert.equal(releasesUrl('https://example.com/x'), null);
  assert.equal(rollbackTag('Realtime-dev.Supabase'), 'pi-control-rollback/realtime-dev.supabase:previous');
});

test('что с обновлением: новая сборка, свежий, собран на месте, реестр молчит, защищённые и не-compose', () => {
  const [kuma, portainer, local, db] = buildFacts(CONTAINERS, IMAGES);
  const fresh = {digest: 'sha256:new', created: '2026-12-20T00:00:00Z', version: '2.1.0', source: null};
  const available = describeUpdate(kuma, fresh);
  assert.deepEqual([available.state, available.canUpdate, available.newVersion, available.changesUrl], ['available', true, '2.1.0', 'https://github.com/louislam/uptime-kuma/releases']);
  const same = describeUpdate(portainer, {...fresh, digest: 'sha256:same'});
  assert.equal(same.state, 'current');
  assert.match(same.note, /сменой метки/);
  // Запущен не через compose: видно, что вышла версия, но кнопки нет.
  const manual = describeUpdate(portainer, fresh);
  assert.deepEqual([manual.state, manual.canUpdate], ['available', false]);
  assert.match(manual.note, /не через compose/);
  assert.equal(describeUpdate(local, 'skipped').state, 'local');
  assert.equal(describeUpdate(kuma, null).state, 'unknown');
  const guarded = describeUpdate(db, fresh);
  assert.deepEqual([guarded.state, guarded.canUpdate], ['available', false]);
  assert.match(guarded.note, /вход в приложение/);
});

test('проверка: один запрос к реестру на образ, собранные на месте не спрашиваются, новые версии первыми', async () => {
  const asked: string[] = [];
  const run: DockerRunner = async (args) => {
    if (args[0] === 'ps') return {stdout: 'c1\nc2\nc3\nc4\n', stderr: ''};
    if (args[0] === 'inspect') return {stdout: CONTAINERS, stderr: ''};
    if (args[0] === 'image') return {stdout: JSON.stringify((JSON.parse(IMAGES) as {Id: string}[]).filter((image) => image.Id === args[2])), stderr: ''};
    if (args[0] === 'buildx') {
      asked.push(args[3]);
      if (args[3].startsWith('supabase/')) throw new DockerError('timeout');
      const digest = args[3].startsWith('portainer') ? 'same' : 'new';
      return {stdout: args[5].includes('.Image') ? remote(digest, '2.1.0') : `"sha256:${digest}"\n`, stderr: ''};
    }
    throw new Error(`лишняя команда: ${args.join(' ')}`);
  };
  const result = await checkUpdates(run, () => new Date('2026-12-24T10:00:00Z'), 'linux/arm64');
  // Подробности читаются только там, где дайджест изменился: у uptime-kuma два запроса, у остальных по одному.
  assert.deepEqual(asked.sort(), ['louislam/uptime-kuma:2', 'louislam/uptime-kuma:2', 'portainer/portainer-ce:2.27.9', 'supabase/postgres:17']);
  assert.equal(result.items[0].newVersion, '2.1.0');
  assert.deepEqual(result.items.map((item) => [item.container, item.state]), [
    ['uptime-kuma', 'available'], ['supabase-db', 'unknown'], ['portainer', 'current'], ['wyoming', 'local'],
  ]);
  assert.equal(result.checkedAt, '2026-12-24T10:00:00.000Z');

  // Лимит реестра: после первого отказа остальные образы не спрашиваются, прежние сведения остаются.
  let requests = 0;
  const limitedRun: DockerRunner = async (args, timeout) => {
    if (args[0] !== 'buildx') return run(args, timeout);
    requests++;
    throw new DockerError('unexpected status from HEAD request: 429 Too Many Requests');
  };
  const limited = await checkUpdates(limitedRun, () => new Date('2026-12-24T16:00:00Z'), 'linux/arm64');
  assert.equal(requests, 1);
  assert.match(limited.items.find((item) => item.container === 'portainer')?.note ?? '', /ограничил число запросов/);
  const merged = keepKnown(limited, result);
  assert.deepEqual(merged.items.find((item) => item.container === 'uptime-kuma')?.state, 'available');
  assert.match(merged.items.find((item) => item.container === 'portainer')?.note ?? '', /с прошлой проверки/);
  assert.equal(merged.items.find((item) => item.container === 'supabase-db')?.state, 'unknown');
});

const FACTS: ContainerFacts = buildFacts(CONTAINERS, IMAGES)[0];
const FAST = {timeoutMs: 40, steadyMs: 20, stepMs: 10, sleep: async () => {}};

/** Docker, в котором новая версия либо поднимается, либо нет. */
function fakeDocker(newWorks: boolean, oldWorks = true) {
  const calls: string[] = [];
  let tagged = 'sha256:new';
  let running = 'sha256:aaa';
  const run: DockerRunner = async (args) => {
    const line = args.join(' ');
    calls.push(line);
    if (args[0] === 'tag' && args[2] === FACTS.image) tagged = args[1];
    if (args[0] === 'compose' && args.includes('up')) running = tagged;
    if (args[0] === 'image') return {stdout: `${tagged}\n`, stderr: ''};
    if (args[0] === 'inspect') {
      const ok = running === 'sha256:new' ? newWorks : oldWorks;
      return {stdout: `${ok}||${ok ? 0 : calls.length}|${running}\n`, stderr: ''};
    }
    return {stdout: '', stderr: ''};
  };
  return {run, calls, running: () => running};
}

test('обновление: новая версия поднялась — прежний образ сохранён под отдельной меткой', async () => {
  const docker = fakeDocker(true);
  const message = await updateTask(docker.run, FACTS, FAST)(() => {});
  assert.match(message, /обновлён и работает/);
  assert.equal(docker.running(), 'sha256:new');
  assert.equal(docker.calls[0], 'tag sha256:aaa pi-control-rollback/uptime-kuma:previous');
  assert.equal(docker.calls[1], 'compose --project-directory /srv/kuma -p kuma -f /srv/kuma/compose.yaml -f /srv/kuma/override.yaml pull uptime-kuma');
  assert.ok(docker.calls.includes('compose --project-directory /srv/kuma -p kuma -f /srv/kuma/compose.yaml -f /srv/kuma/override.yaml up -d --no-deps uptime-kuma'));
  // Сам образ под рабочую метку обратно не возвращался.
  assert.ok(!docker.calls.includes('tag sha256:aaa louislam/uptime-kuma:2'));
});

test('обновление: новая версия не поднялась — возвращается прежний образ, задача кончается ошибкой', async () => {
  const docker = fakeDocker(false);
  await assert.rejects(updateTask(docker.run, FACTS, FAST)(() => {}), /не поднялась .* Вернул прежнюю, она работает/);
  assert.equal(docker.running(), 'sha256:aaa');
  assert.ok(docker.calls.includes('tag sha256:aaa louislam/uptime-kuma:2'));
  // И прежняя не встала — об этом сказано прямо.
  await assert.rejects(updateTask(fakeDocker(false, false).run, FACTS, FAST)(() => {}), /прежняя после возврата тоже/);
});

test('обновление: в реестре то же самое — контейнер не пересоздаётся', async () => {
  const calls: string[] = [];
  const run: DockerRunner = async (args) => {
    calls.push(args.join(' '));
    return {stdout: args[0] === 'image' ? 'sha256:aaa\n' : '', stderr: ''};
  };
  assert.match(await updateTask(run, FACTS, FAST)(() => {}), /новой версии в реестре нет/);
  assert.ok(!calls.some((call) => call.includes(' up ')));
  await assert.rejects(updateTask(run, {...FACTS, compose: null}, FAST)(() => {}), /не через compose/);
});

test('ожидание: своя проверка здоровья решает сама, без неё нужен ровный отрезок без перезапусков', async () => {
  const states = (list: string[]): DockerRunner => {
    let index = 0;
    return async () => ({stdout: list[Math.min(index++, list.length - 1)], stderr: ''});
  };
  assert.equal(await waitHealthy(states(['true|starting|0|x', 'true|healthy|0|x']), 'c', FAST), null);
  assert.match((await waitHealthy(states(['true|unhealthy|0|x']), 'c', FAST)) ?? '', /не проходит/);
  assert.equal(await waitHealthy(states(['true||0|x']), 'c', FAST), null);
  // Перезапуски сбивают счёт: контейнер, который падает по кругу, поднявшимся не считается.
  assert.match((await waitHealthy(states(['true||1|x', 'true||2|x', 'true||3|x', 'true||4|x', 'true||5|x', 'true||6|x']), 'c', FAST)) ?? '', /перезапускается/);
  assert.match((await waitHealthy(states(['false||0|x']), 'c', FAST)) ?? '', /не запущен/);
  assert.match((await waitHealthy(states(['true|starting|0|x']), 'c', FAST)) ?? '', /так и не прошла/);
});
