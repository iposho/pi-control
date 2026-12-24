import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import type {ContainerUpdate, ContainerUpdates} from '../../../src/api/client.ts';
import type {JobTask} from '../../jobs.ts';
import type {DockerRunner} from './containers.ts';

type Json = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const obj = (value: unknown): Json => (value && typeof value === 'object' ? (value as Json) : {});

/** Что нужно знать о контейнере, чтобы проверить и обновить его образ. */
export interface ContainerFacts {
  name: string;
  /** Как образ записан в настройках контейнера: `louislam/uptime-kuma:2`. */
  image: string;
  /** Образ, из которого контейнер запущен сейчас. */
  imageId: string;
  /** Дайджесты этого образа в реестре; пусто — образ собран на сервере. */
  repoDigests: string[];
  created: string | null;
  version: string | null;
  source: string | null;
  compose: {project: string; service: string; workingDir: string; files: string[]} | null;
}

const IMAGE_ID = /^(sha256:)?[0-9a-f]{12,64}$/;

/** Разбирает `docker inspect` контейнеров и их образов. */
export function buildFacts(containersJson: string, imagesJson: string): ContainerFacts[] {
  const images = new Map<string, Json>();
  for (const image of JSON.parse(imagesJson || '[]') as Json[]) images.set(text(image.Id), image);
  return (JSON.parse(containersJson || '[]') as Json[]).map((container): ContainerFacts => {
    const config = obj(container.Config);
    const labels = obj(config.Labels);
    const image = obj(images.get(text(container.Image)));
    const imageLabels = obj(obj(image.Config).Labels);
    const project = text(labels['com.docker.compose.project']);
    const service = text(labels['com.docker.compose.service']);
    const workingDir = text(labels['com.docker.compose.project.working_dir']);
    const files = text(labels['com.docker.compose.project.config_files']).split(',').filter(Boolean);
    return {
      name: text(container.Name).replace(/^\//, ''),
      // Контейнер, запущенный по идентификатору образа, сравниваем по метке, под которой этот образ лежит на сервере.
      image: IMAGE_ID.test(text(config.Image)) && Array.isArray(image.RepoTags) && typeof image.RepoTags[0] === 'string' ? image.RepoTags[0] : text(config.Image),
      imageId: text(container.Image),
      repoDigests: Array.isArray(image.RepoDigests) ? image.RepoDigests.filter((item): item is string => typeof item === 'string') : [],
      created: text(image.Created) || null,
      version: text(imageLabels['org.opencontainers.image.version']) || null,
      source: text(imageLabels['org.opencontainers.image.source']) || null,
      compose: project && service && workingDir && files.length > 0 ? {project, service, workingDir, files} : null,
    };
  });
}

export async function readFacts(run: DockerRunner): Promise<ContainerFacts[]> {
  const ids = (await run(['ps', '--all', '--quiet', '--no-trunc'])).stdout.split('\n').filter(Boolean);
  if (ids.length === 0) return [];
  const containers = (await run(['inspect', ...ids])).stdout;
  const imageIds = [...new Set((JSON.parse(containers) as Json[]).map((item) => text(item.Image)).filter(Boolean))];
  // Образ могли удалить, пока контейнер работает: тогда о нём просто ничего не известно.
  const images = await Promise.all(imageIds.map((id) => run(['image', 'inspect', id]).then((out) => JSON.parse(out.stdout) as Json[], () => [])));
  return buildFacts(containers, JSON.stringify(images.flat()));
}

/** Что отвечает реестр про образ: дайджест и сведения о сборке под этот сервер. */
export interface RemoteImage {
  digest: string;
  created: string | null;
  version: string | null;
  source: string | null;
}

/** Разбирает вывод `docker buildx imagetools inspect --format '{{json .Manifest.Digest}}\n{{json .Image}}'`. */
export function parseRemote(output: string, platform: string): RemoteImage | null {
  const newline = output.indexOf('\n');
  if (newline === -1) return null;
  try {
    const digest = JSON.parse(output.slice(0, newline)) as unknown;
    if (typeof digest !== 'string' || !digest.startsWith('sha256:')) return null;
    const raw = obj(JSON.parse(output.slice(newline + 1)));
    // Многоплатформенный образ — словарь по платформам; одноплатформенный — сразу описание.
    const image = 'config' in raw || 'created' in raw ? raw : obj(raw[platform] ?? Object.values(raw)[0]);
    const labels = obj(obj(image.config).Labels);
    return {
      digest,
      created: text(image.created) || null,
      version: text(labels['org.opencontainers.image.version']) || null,
      source: text(labels['org.opencontainers.image.source']) || null,
    };
  } catch {
    return null;
  }
}

/** Образ взят из реестра по имени и метке, а не собран на месте и не задан идентификатором. */
export function isRegistryImage(facts: ContainerFacts): boolean {
  return facts.repoDigests.length > 0 && !IMAGE_ID.test(facts.image) && !facts.image.endsWith(':local');
}

/** Метка — точная версия («v2.199.0», «3.9.5»): под ней новый образ появляется редко, новая версия — это другая метка. */
export function isPinnedTag(image: string): boolean {
  const tag = image.includes(':') ? image.slice(image.lastIndexOf(':') + 1) : 'latest';
  return /\d+\.\d+\.\d+/.test(tag);
}

/** Страница со списком изменений: у проектов на GitHub — релизы. */
export function releasesUrl(source: string | null): string | null {
  if (!source) return null;
  const match = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+/.exec(source);
  return match ? `${match[0].replace(/\.git$/, '')}/releases` : null;
}

/** Контейнеры, которые отсюда не обновляются: через них проверяется вход в само приложение. */
const PROTECTED = new Set(['supabase-kong', 'supabase-auth', 'supabase-db']);

export function describeUpdate(facts: ContainerFacts, remote: RemoteImage | null | 'skipped'): ContainerUpdate {
  const base = {
    container: facts.name,
    image: facts.image,
    currentCreated: facts.created,
    currentVersion: facts.version,
    newCreated: null as string | null,
    newVersion: null as string | null,
    changesUrl: releasesUrl(facts.source),
    canUpdate: false,
  };
  if (!isRegistryImage(facts)) return {...base, state: 'local', note: 'Образ собран на этом сервере: обновляется пересборкой.'};
  if (remote === 'skipped' || remote === null) return {...base, state: 'unknown', note: 'Реестр не ответил. Попробуйте проверить позже.'};
  const pinned = isPinnedTag(facts.image);
  if (facts.repoDigests.some((digest) => digest.endsWith(`@${remote.digest}`))) {
    return {
      ...base,
      state: 'current',
      note: pinned ? 'Свежий для своей метки. Метка — точная версия: новая версия ставится сменой метки в compose.' : 'Свежий.',
    };
  }
  const blocked = PROTECTED.has(facts.name)
    ? 'Через этот контейнер проверяется вход в приложение: обновляйте его на сервере вручную.'
    : !facts.compose
      ? 'Контейнер запущен не через compose: приложение не знает, как пересоздать его с теми же настройками.'
      : null;
  return {
    ...base,
    state: 'available',
    newCreated: remote.created,
    newVersion: remote.version,
    changesUrl: releasesUrl(remote.source ?? facts.source),
    canUpdate: blocked === null,
    note: blocked ?? 'Вышла новая сборка этой метки.',
  };
}

export const SERVER_PLATFORM = `linux/${process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : process.arch}`;

/** Реестр отказал из-за лимита запросов: Docker Hub считает обращения без входа. */
const isLimited = (error: unknown) => error instanceof Error && /429|too many requests|rate limit/i.test(error.message);

/**
 * Спрашивает реестры обо всех образах. Запросы берегутся: у Docker Hub на них лимит.
 * Сначала — только дайджест метки (один лёгкий запрос на образ); подробности о новой сборке
 * читаются лишь там, где дайджест изменился. После первого отказа по лимиту остальные не спрашиваются.
 */
export async function checkUpdates(run: DockerRunner, now: () => Date = () => new Date(), platform = SERVER_PLATFORM): Promise<ContainerUpdates> {
  const facts = await readFacts(run);
  const byRef = new Map<string, ContainerFacts>();
  for (const item of facts) if (isRegistryImage(item) && !byRef.has(item.image)) byRef.set(item.image, item);
  const remotes = new Map<string, RemoteImage | null>();
  let limited = false;
  for (const [ref, item] of byRef) {
    if (limited) break;
    try {
      const digest = JSON.parse((await run(['buildx', 'imagetools', 'inspect', ref, '--format', '{{json .Manifest.Digest}}'], 40_000)).stdout) as unknown;
      if (typeof digest !== 'string') continue;
      if (item.repoDigests.some((known) => known.endsWith(`@${digest}`))) {
        remotes.set(ref, {digest, created: null, version: null, source: null});
        continue;
      }
      const details = await run(['buildx', 'imagetools', 'inspect', ref, '--format', '{{json .Manifest.Digest}}\n{{json .Image}}'], 40_000).catch(() => null);
      remotes.set(ref, (details && parseRemote(details.stdout, platform)) ?? {digest, created: null, version: null, source: null});
    } catch (error) {
      limited = isLimited(error);
    }
  }
  const weight = {available: 0, unknown: 1, current: 2, local: 3};
  const items = facts
    .map((item) => {
      const update = describeUpdate(item, isRegistryImage(item) ? (remotes.get(item.image) ?? null) : 'skipped');
      return limited && update.state === 'unknown'
        ? {...update, note: 'Реестр ограничил число запросов. Лимит снимается за несколько часов — проверьте позже.'}
        : update;
    })
    .sort((a, b) => weight[a.state] - weight[b.state] || a.container.localeCompare(b.container));
  return {checkedAt: now().toISOString(), checking: false, items};
}

/** Реестр не ответил — оставляем то, что знали о том же образе с прошлой проверки, а не теряем это. */
export function keepKnown(next: ContainerUpdates, previous: ContainerUpdates | null): ContainerUpdates {
  if (!previous) return next;
  return {
    ...next,
    items: next.items.map((item) => {
      if (item.state !== 'unknown') return item;
      const before = previous.items.find((old) => old.container === item.container && old.image === item.image && old.currentCreated === item.currentCreated);
      return before && before.state !== 'unknown' ? {...before, note: `${before.note} Сведения с прошлой проверки: сейчас реестр не ответил.`.replace(/( Сведения с прошлой проверки: сейчас реестр не ответил\.)+/, '$1')} : item;
    }),
  };
}

/** Последняя проверка хранится в файле: после перезапуска сервера список не пустеет. */
export function createUpdatesCache(filePath: string | null) {
  let value: ContainerUpdates | null = null;
  if (filePath) {
    try {
      value = JSON.parse(readFileSync(filePath, 'utf8')) as ContainerUpdates;
    } catch {
      // Проверок ещё не было.
    }
  }
  return {
    get: () => value,
    set(next: ContainerUpdates) {
      value = next;
      if (!filePath) return;
      try {
        mkdirSync(path.dirname(filePath), {recursive: true});
        writeFileSync(filePath, JSON.stringify(next));
      } catch (error) {
        console.error('[docker] не удалось сохранить проверку обновлений:', error instanceof Error ? error.message : error);
      }
    },
  };
}

/* ---------- Обновление одного контейнера с откатом ---------- */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface Health {
  running: boolean;
  /** healthy / unhealthy / starting; пусто — у контейнера нет своей проверки. */
  health: string;
  restarts: number;
  imageId: string;
}

export async function readHealth(run: DockerRunner, name: string): Promise<Health | null> {
  const out = await run(['inspect', name, '--format', '{{.State.Running}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.RestartCount}}|{{.Image}}']).catch(() => null);
  if (!out) return null;
  const [running, health, restarts, imageId] = out.stdout.trim().split('|');
  return {running: running === 'true', health: health ?? '', restarts: Number(restarts) || 0, imageId: imageId ?? ''};
}

export interface WaitOptions {
  /** Сколько всего ждать, пока контейнер поднимется. */
  timeoutMs: number;
  /** Сколько контейнер должен проработать подряд без перезапусков, если своей проверки у него нет. */
  steadyMs: number;
  stepMs: number;
  sleep?: (ms: number) => Promise<unknown>;
}

export const DEFAULT_WAIT: WaitOptions = {timeoutMs: 150_000, steadyMs: 25_000, stepMs: 5_000};

/**
 * Ждёт, пока контейнер поднимется. С собственной проверкой — до «healthy»;
 * без неё — пока не проработает подряд `steadyMs` без перезапусков. null — поднялся, иначе причина.
 */
export async function waitHealthy(run: DockerRunner, name: string, options: WaitOptions = DEFAULT_WAIT): Promise<string | null> {
  const pause = options.sleep ?? sleep;
  let steady = 0;
  let restarts: number | null = null;
  let last = 'контейнер не найден';
  for (let waited = 0; waited <= options.timeoutMs; waited += options.stepMs) {
    await pause(options.stepMs);
    const state = await readHealth(run, name);
    if (!state) {
      steady = 0;
      continue;
    }
    if (state.health === 'healthy') return null;
    if (state.health === 'unhealthy') return 'проверка здоровья контейнера не проходит';
    const restarted = restarts !== null && state.restarts !== restarts;
    restarts = state.restarts;
    if (!state.running || restarted) {
      steady = 0;
      last = state.running ? 'контейнер перезапускается' : 'контейнер не запущен';
      continue;
    }
    last = 'проверка здоровья так и не прошла';
    // «starting» — ждём вердикта самой проверки, а не считаем секунды.
    if (state.health === '') {
      steady += options.stepMs;
      if (steady >= options.steadyMs) return null;
    }
  }
  return last;
}

const composeArgs = (compose: NonNullable<ContainerFacts['compose']>) => [
  'compose',
  '--project-directory',
  compose.workingDir,
  '-p',
  compose.project,
  ...compose.files.flatMap((file) => ['-f', file]),
];

/** Под этим именем сохраняется прежний образ: его не унесёт очистка, и к нему можно вернуться. */
export const rollbackTag = (name: string) => `pi-control-rollback/${name.toLowerCase().replace(/[^a-z0-9_.-]/g, '-')}:previous`;

/**
 * Задача «обновить контейнер»: скачать новый образ, пересоздать контейнер, дождаться, что он поднялся.
 * Не поднялся — прежний образ возвращается под ту же метку, и контейнер пересоздаётся из него.
 */
export function updateTask(run: DockerRunner, facts: ContainerFacts, wait: WaitOptions = DEFAULT_WAIT): JobTask {
  return async (progress) => {
    const compose = facts.compose;
    if (!compose) throw new Error('Контейнер запущен не через compose');
    const base = composeArgs(compose);
    const up = () => run([...base, 'up', '-d', '--no-deps', compose.service], 180_000);

    progress(`${facts.name}: запоминаю прежний образ...`);
    await run(['tag', facts.imageId, rollbackTag(facts.name)]);
    progress(`${facts.name}: скачиваю новый образ — это может занять несколько минут...`);
    await run([...base, 'pull', compose.service], 900_000);
    const pulled = (await run(['image', 'inspect', facts.image, '--format', '{{.Id}}'])).stdout.trim();
    if (pulled === facts.imageId) return `${facts.name}: новой версии в реестре нет, контейнер не трогал`;

    progress(`${facts.name}: пересоздаю контейнер...`);
    let problem: string | null;
    try {
      await up();
      progress(`${facts.name}: жду, пока поднимется...`);
      problem = await waitHealthy(run, facts.name, wait);
    } catch (error) {
      problem = `не пересоздался: ${error instanceof Error ? error.message : 'ошибка Docker'}`;
    }
    if (problem === null) return `${facts.name}: обновлён и работает. Прежний образ сохранён на случай отката`;

    progress(`${facts.name}: новая версия не поднялась (${problem}) — возвращаю прежнюю...`);
    await run(['tag', facts.imageId, facts.image]);
    await up();
    const back = await waitHealthy(run, facts.name, wait);
    throw new Error(
      back === null
        ? `${facts.name}: новая версия не поднялась (${problem}). Вернул прежнюю, она работает`
        : `${facts.name}: новая версия не поднялась (${problem}), и прежняя после возврата тоже: ${back}. Нужно смотреть на сервере`
    );
  };
}
