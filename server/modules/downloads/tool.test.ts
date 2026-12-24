import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import express from 'express';
import {createDownloadsModule} from './index.ts';
import type {Downloader} from './index.ts';
import {parseVariant, parseVersion, planUpdate} from './tool.ts';
import type {ToolFiles, ToolRunner} from './tool.ts';

const EXE = '[debug] Command-line config: [\'-v\']\n[debug] yt-dlp version stable@2026.12.12 from yt-dlp/yt-dlp (linux_aarch64_exe)\n';
const PIP = 'Deprecated Feature: старый Python\n[debug] yt-dlp version stable@2025.10.14 from yt-dlp/yt-dlp [a98e7f9f5] (pip)\n';
const DEB = '[debug] yt-dlp version 2023.03.04 [392389b7d] (source)\n';

const files = (over: Partial<ToolFiles> = {}): ToolFiles => ({
  resolve: (command) => (command.includes('/') ? command : `/usr/local/bin/${command}`),
  writable: () => false,
  shebang: () => null,
  ...over,
});

/** Подставной yt-dlp: помнит вызовы, отвечает версией и строкой о способе установки. */
function fakeTool(info: string, versions: string[]) {
  const calls: string[][] = [];
  let updates = 0;
  const run: ToolRunner = async (command, args) => {
    calls.push([command, ...args]);
    if (args.includes('--version')) return {ok: true, stdout: `${versions[Math.min(updates, versions.length - 1)]}\n`, stderr: ''};
    if (args.includes('-v')) return {ok: false, stdout: '', stderr: info};
    if (command === 'pyenv') return {ok: true, stdout: '/home/u/.pyenv/versions/3.12.1/bin/yt-dlp\n', stderr: ''};
    updates++;
    return {ok: true, stdout: 'Updated yt-dlp\n', stderr: ''};
  };
  return {run, calls, updateCalls: () => calls.filter((call) => call.includes('--update-to') || call.includes('pip'))};
}

describe('обновление yt-dlp: выбор команды', () => {
  test('версия и способ установки читаются из вывода программы', () => {
    assert.equal(parseVersion('2026.12.12\n'), '2026.12.12');
    assert.equal(parseVersion('2025.10.14.232845\n'), '2025.10.14.232845');
    assert.equal(parseVersion('command not found'), null);
    assert.equal(parseVariant(EXE), 'linux_aarch64_exe');
    assert.equal(parseVariant(PIP), 'pip');
    assert.equal(parseVariant(DEB), 'source');
    assert.equal(parseVariant('ерунда'), null);
  });

  test('готовая программа обновляет себя сама; чужой файл — через sudo -n', async () => {
    const tool = fakeTool(EXE, ['2026.12.12']);
    assert.deepEqual(await planUpdate('yt-dlp', tool.run, files({writable: () => true})), {
      command: '/usr/local/bin/yt-dlp',
      args: ['--update-to', 'stable'],
    });
    assert.deepEqual(await planUpdate('yt-dlp', tool.run, files()), {
      command: 'sudo',
      args: ['-n', '/usr/local/bin/yt-dlp', '--update-to', 'stable'],
    });
  });

  test('pip: обновляет тот Python, которым программа запускается, в том числе за обёрткой pyenv', async () => {
    const tool = fakeTool(PIP, ['2025.10.14']);
    const pip = ['-m', 'pip', 'install', '--upgrade', '--disable-pip-version-check', '--no-input', 'yt-dlp'];
    assert.deepEqual(
      await planUpdate('/opt/venv/bin/yt-dlp', tool.run, files({shebang: () => '/opt/venv/bin/python3'})),
      {command: '/opt/venv/bin/python3', args: pip}
    );
    const seen: string[] = [];
    const shim = files({
      resolve: () => '/home/u/.pyenv/shims/yt-dlp',
      shebang: (file) => (seen.push(file), '/home/u/.pyenv/versions/3.12.1/bin/python3.12'),
    });
    assert.deepEqual(await planUpdate('yt-dlp', tool.run, shim), {command: '/home/u/.pyenv/versions/3.12.1/bin/python3.12', args: pip});
    assert.deepEqual(seen, ['/home/u/.pyenv/versions/3.12.1/bin/yt-dlp']);
    // Непонятная первая строка — команду не выдумываем.
    assert.ok('refuse' in (await planUpdate('/opt/venv/bin/yt-dlp', tool.run, files({shebang: () => '/usr/bin/env bash -c reboot'}))));
  });

  test('пакет системы и пропавшая программа — отказ с объяснением', async () => {
    const deb = await planUpdate('yt-dlp', fakeTool(DEB, ['2023.03.04']).run, files());
    assert.ok('refuse' in deb && /пакетом системы/.test(deb.refuse));
    const missing = await planUpdate('yt-dlp', fakeTool(EXE, ['1']).run, files({resolve: () => null}));
    assert.ok('refuse' in missing && /не найдена/.test(missing.refuse));
  });
});

describe('API обновления yt-dlp', () => {
  const serve = async (options: {run: ToolRunner; files?: ToolFiles; downloader?: Downloader}) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-tool-'));
    const app = express();
    app.use((req, res, next) => {
      const role = req.headers['x-role'] === 'admin' ? 'admin' : 'superuser';
      res.locals.user = {id: role, email: `${role}@example.com`, role};
      next();
    });
    app.use(
      createDownloadsModule({
        dir,
        downloader: options.downloader ?? (async () => {}),
        freeBytes: async () => 10 * 1024 ** 3,
        toolRunner: options.run,
        toolFiles: options.files ?? files(),
      }).createRouter()
    );
    const server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return {
      call: (method: string, url: string, body?: unknown, role = 'superuser') =>
        fetch(base + url, {
          method,
          headers: {'content-type': 'application/json', 'x-role': role},
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      close: async () => {
        await new Promise((resolve) => server.close(resolve));
        await rm(dir, {recursive: true, force: true});
      },
    };
  };

  test('версия видна всем, обновляет только суперпользователь; ответ — было и стало', async () => {
    const tool = fakeTool(EXE, ['2026.11.01', '2026.12.12']);
    const api = await serve({run: tool.run});
    try {
      assert.deepEqual(await (await api.call('GET', '/tool', undefined, 'admin')).json(), {version: '2026.11.01', canUpdate: false});
      assert.equal((await api.call('POST', '/update-tool', undefined, 'admin')).status, 403);
      assert.deepEqual(tool.updateCalls(), []);

      const res = await api.call('POST', '/update-tool');
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {ok: true, message: 'yt-dlp обновлён: 2026.11.01 → 2026.12.12', from: '2026.11.01', to: '2026.12.12'});
      assert.deepEqual(tool.updateCalls(), [['sudo', '-n', '/usr/local/bin/yt-dlp', '--update-to', 'stable']]);
      // Запомненная версия после обновления сброшена.
      assert.deepEqual(await (await api.call('GET', '/tool')).json(), {version: '2026.12.12', canUpdate: true});

      const again = await (await api.call('POST', '/update-tool')).json();
      assert.equal(again.message, 'yt-dlp уже последней версии: 2026.12.12');
    } finally {
      await api.close();
    }
  });

  test('пока идёт загрузка — 409, обновление не запускается', async () => {
    let finish: () => void = () => {};
    const tool = fakeTool(EXE, ['2026.11.01', '2026.12.12']);
    const api = await serve({run: tool.run, downloader: () => new Promise<void>((resolve) => (finish = resolve))});
    try {
      assert.equal((await api.call('POST', '/', {url: 'https://example.com/v', format: 'audio'})).status, 202);
      const res = await api.call('POST', '/update-tool');
      assert.equal(res.status, 409);
      assert.match((await res.json()).error.message, /идёт загрузка/);
      assert.deepEqual(tool.updateCalls(), []);
    } finally {
      finish();
      await api.close();
    }
  });

  test('пока идёт обновление: второе — 409, а новая загрузка ждёт его конца', async () => {
    let release: () => void = () => {};
    const started: string[] = [];
    const run: ToolRunner = async (command, args) => {
      if (args.includes('--version')) return {ok: true, stdout: '2026.12.12\n', stderr: ''};
      if (args.includes('-v')) return {ok: false, stdout: '', stderr: EXE};
      await new Promise<void>((resolve) => (release = resolve));
      return {ok: true, stdout: '', stderr: ''};
    };
    const api = await serve({run, downloader: async (args) => void started.push(args.url)});
    try {
      const first = api.call('POST', '/update-tool');
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal((await api.call('POST', '/update-tool')).status, 409);
      assert.equal((await api.call('POST', '/', {url: 'https://example.com/v', format: 'audio'})).status, 202);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(started, [], 'загрузка не стартует, пока файл программы заменяется');
      release();
      assert.equal((await first).status, 200);
      await new Promise((resolve) => setTimeout(resolve, 50));
      assert.deepEqual(started, ['https://example.com/v']);
    } finally {
      await api.close();
    }
  });

  test('сбой обновления — 502 с последней строкой вывода; пакет системы — 409', async () => {
    const failing: ToolRunner = async (_command, args) => {
      if (args.includes('--version')) return {ok: true, stdout: '2026.11.01\n', stderr: ''};
      if (args.includes('-v')) return {ok: false, stdout: '', stderr: EXE};
      return {ok: false, stdout: 'Latest version: 2026.12.12\n', stderr: 'ERROR: Unable to write to /usr/local/bin/yt-dlp\n'};
    };
    const api = await serve({run: failing});
    try {
      const res = await api.call('POST', '/update-tool');
      assert.equal(res.status, 502);
      assert.match((await res.json()).error.message, /^yt-dlp не обновился: ERROR: Unable to write/);
    } finally {
      await api.close();
    }
    const deb = await serve({run: fakeTool(DEB, ['2023.03.04']).run});
    try {
      assert.equal((await deb.call('POST', '/update-tool')).status, 409);
    } finally {
      await deb.close();
    }
  });

  test('yt-dlp не отвечает — версия null, экран не ломается', async () => {
    const api = await serve({run: async () => ({ok: false, stdout: '', stderr: 'spawn yt-dlp ENOENT'})});
    try {
      assert.deepEqual(await (await api.call('GET', '/tool')).json(), {version: null, canUpdate: true});
    } finally {
      await api.close();
    }
  });
});
