import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile} from 'node:fs/promises';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {describe, test} from 'node:test';
import express from 'express';
import {createJobStore} from '../../jobs.ts';
import type {ServerModule} from '../types.ts';
import {createBackupsModule, isDeletableName, remotePath} from './index.ts';
import {
  applySchedule,
  cleanChange,
  type CrontabRunner,
  describeSchedule,
  findBackupLines,
  OFF_PREFIX,
  onlyScheduleChanged,
  parseDays,
  rewriteSchedule,
  ScheduleError,
} from './schedule.ts';
import {DEFAULT_SETTINGS, excludeProblem, parseSettings, serializeSettings, SETTINGS_HEADER, validateSettings, writeSettings} from './settings.ts';

async function serve(module: ServerModule) {
  const app = express();
  app.use((req, res, next) => {
    const role = req.headers['x-role'] === 'admin' ? 'admin' : 'superuser';
    res.locals.user = {id: role === 'admin' ? 'u2' : 'u1', email: `${role}@example.com`, role};
    next();
  });
  app.use(module.createRouter());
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
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const COMMAND = '/home/user/bin/backup';

/** Crontab той же формы, что на настоящем сервере: комментарии, пустые строки, переменные, похожие команды. */
const CRONTAB = [
  '# Edit this file to introduce tasks to be run by cron.',
  '# 0 5 * * 1 tar -zcf /var/backups/home.tgz /home/',
  'MAILTO=""',
  'PATH=/usr/local/bin:/usr/bin:/bin',
  '',
  '# Бэкап системы каждый день в 8:00',
  `# 0 7 * * * ${COMMAND} --старый-вариант`,
  `0 8 * * * ${COMMAND} >> /var/log/backups/backup.log 2>&1`,
  `30 3 1 * * if ${COMMAND}-verify >> /var/log/backups/backup-verify.log 2>&1; then /home/user/bin/notify "backup-verify" "completed" "Проверка ${COMMAND} прошла"; else /home/user/bin/notify "backup-verify" "failed"; fi`,
  `15 4 * * * ${COMMAND}-verify --quick`,
  '*/2 * * * * /usr/bin/python3 /home/user/bin/sensor.py >> /var/log/sensor.log 2>&1',
  '',
  '30 23 * * * /home/user/bin/set-volume 70 >/dev/null 2>&1',
  '',
].join('\n');

const BACKUP_INDEX = 7;

/** Подменный crontab: хранит текст в памяти и считает обращения. */
function fakeCrontab(initial: string, behaviour: {failWrite?: boolean; corruptWrite?: boolean} = {}) {
  const state = {text: initial, writes: [] as string[]};
  const runner: CrontabRunner = {
    read: async () => state.text,
    write: async (text) => {
      state.writes.push(text);
      if (behaviour.failWrite && state.writes.length === 1) throw new Error('bad minute');
      // «Испорченная» запись: crontab принял текст, но сохранил не то — только в первый раз.
      state.text = behaviour.corruptWrite && state.writes.length === 1 ? `${text}# мусор\n` : text;
    },
  };
  return {state, runner};
}

describe('копии: настройки', () => {
  test('файла нет или он пуст — значения по умолчанию', () => {
    assert.deepEqual(parseSettings(''), DEFAULT_SETTINGS);
    assert.deepEqual(parseSettings('# только комментарий\n\n'), DEFAULT_SETTINGS);
  });

  test('значения по умолчанию записываются строками КЛЮЧ=значение без кавычек', () => {
    assert.equal(
      serializeSettings(DEFAULT_SETTINGS),
      [
        SETTINGS_HEADER,
        'KEEP_DAYS=3',
        'MAX_ARCHIVE_SIZE=10737418240',
        'MIN_DRIVE_FREE_SPACE=2147483648',
        'BACKUP_DOCKER_VOLUMES=true',
        'BACKUP_PORTAINER_VOLUME=false',
        'BACKUP_SUPABASE_DATA=true',
        'BACKUP_SUPABASE_VOLUMES=false',
        'N8N_CONTAINER_STOP=true',
        '',
      ].join('\n')
    );
  });

  test('запись и чтение возвращают те же настройки', () => {
    const settings = {
      keepDays: 14,
      maxArchiveBytes: 25 * 1024 ** 3,
      minDriveFreeBytes: 0,
      dockerVolumes: false,
      portainerVolume: true,
      supabaseData: false,
      supabaseVolumes: true,
      stopN8n: false,
      exclude: ['/home/user/Видео и фото', '/mnt/disk/a_b-c.d/@eaDir+1', '/srv'],
    };
    const text = serializeSettings(settings);
    assert.deepEqual(parseSettings(text), settings);
    assert.equal(serializeSettings(parseSettings(text)), text);
    assert.equal(text.split('\n').filter((line) => line.startsWith('EXCLUDE=')).length, 3);
    assert.doesNotMatch(text, /["'`$;\\]/);
  });

  test('в путь исключённой папки не проходит ничего, что поняла бы оболочка', () => {
    for (const bad of [
      '/home/$(rm -rf ~)',
      '/home/`id`',
      '/home/"кавычки"',
      "/home/'кавычки'",
      '/home/a;reboot',
      '/home/a\nKEEP_DAYS=1',
      '/home/a\r',
      '/home/a|b',
      '/home/a&b',
      '/home/a>b',
      '/home/a*',
      '/home/a\\b',
      '/home/${HOME}',
      '/home/a#b',
      '/home/a=b',
      '/home/../etc',
      '/..',
      '/home/a/..',
      'home/user',
      '~/Downloads',
      '',
      '/home/a ',
      `/${'a'.repeat(200)}`,
      5,
      null,
    ]) {
      assert.notEqual(excludeProblem(bad), null, JSON.stringify(bad));
      assert.equal(validateSettings({...DEFAULT_SETTINGS, exclude: [bad]}).ok, false, JSON.stringify(bad));
    }
    for (const good of ['/', '/home/user/.cache', '/home/user/Мои документы', '/a..b/c', '/mnt/x@y+z']) {
      assert.equal(excludeProblem(good), null, good);
    }
  });

  test('числа и выключатели вне границ отклоняются', () => {
    const bad: Record<string, unknown>[] = [
      {keepDays: 0}, {keepDays: 31}, {keepDays: 2.5}, {keepDays: '3'}, {keepDays: NaN},
      {maxArchiveBytes: 1024 ** 3 - 1}, {maxArchiveBytes: 100 * 1024 ** 3 + 1},
      {minDriveFreeBytes: -1}, {minDriveFreeBytes: 50 * 1024 ** 3 + 1},
      {dockerVolumes: 'true'}, {stopN8n: 1}, {supabaseData: undefined},
      {exclude: '/home'}, {exclude: Array.from({length: 31}, (_, i) => `/p${i}`)},
    ];
    for (const patch of bad) assert.equal(validateSettings({...DEFAULT_SETTINGS, ...patch}).ok, false, JSON.stringify(patch));
    for (const whole of [null, 'x', [], 5]) assert.equal(validateSettings(whole).ok, false);
    assert.throws(() => serializeSettings({...DEFAULT_SETTINGS, exclude: ['/a;b']}));
    assert.throws(() => serializeSettings({...DEFAULT_SETTINGS, keepDays: 99}));
  });

  test('лишние поля отбрасываются, повторы папок склеиваются', () => {
    const checked = validateSettings({...DEFAULT_SETTINGS, exclude: ['/a', '/a', '/b'], command: 'rm -rf /'});
    assert.ok(checked.ok);
    assert.deepEqual(checked.settings.exclude, ['/a', '/b']);
    assert.equal('command' in checked.settings, false);
  });

  test('испорченный вручную файл читается: плохие строки заменяются значениями по умолчанию', () => {
    const text = [
      'KEEP_DAYS=$(reboot)',
      'MAX_ARCHIVE_SIZE="21474836480"',
      'MIN_DRIVE_FREE_SPACE=1073741824',
      'BACKUP_DOCKER_VOLUMES=yes',
      'BACKUP_PORTAINER_VOLUME=true\r',
      'EXCLUDE=/ok/path',
      'EXCLUDE=/bad/`id`',
      'EXCLUDE=relative',
      'UNKNOWN=1',
      'без знака равно',
    ].join('\n');
    assert.deepEqual(parseSettings(text), {
      ...DEFAULT_SETTINGS,
      minDriveFreeBytes: 1024 ** 3,
      portainerVolume: true,
      exclude: ['/ok/path'],
    });
  });

  test('файл пишется целиком, с правами 600 и без временных остатков', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-backup-settings-'));
    try {
      const file = path.join(dir, 'вложенная', 'backup-settings.env');
      await writeSettings(file, {...DEFAULT_SETTINGS, keepDays: 5});
      await writeSettings(file, {...DEFAULT_SETTINGS, keepDays: 7});
      assert.equal(parseSettings(await readFile(file, 'utf8')).keepDays, 7);
      assert.equal((await stat(file)).mode & 0o777, 0o600);
      assert.deepEqual(await readdir(path.dirname(file)), ['backup-settings.env']);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('копии: расписание в crontab', () => {
  test('находится только строка, которая запускает сам скрипт', () => {
    const lines = findBackupLines(CRONTAB, COMMAND);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].index, BACKUP_INDEX);
    assert.equal(lines[0].enabled, true);
    assert.deepEqual(lines[0].fields, ['0', '8', '*', '*', '*']);
    assert.equal(lines[0].command, `${COMMAND} >> /var/log/backups/backup.log 2>&1`);
  });

  test('backup-verify, строка с if … then, комментарии и переменные не считаются копированием', () => {
    const without = CRONTAB.split('\n').filter((_, index) => index !== BACKUP_INDEX).join('\n');
    assert.deepEqual(findBackupLines(without, COMMAND), []);
    assert.equal(describeSchedule(without, COMMAND).schedule.editable, false);
    assert.deepEqual(findBackupLines(`BACKUP=1 2 3 4 5 ${COMMAND}\n`, COMMAND), []);
    assert.deepEqual(findBackupLines(`0 8 * * * /usr/bin/nice ${COMMAND}\n`, COMMAND), []);
    assert.deepEqual(findBackupLines(`0 8 * * * ${COMMAND}.old\n`, COMMAND), []);
  });

  test('команда без аргументов и с табуляцией тоже подходит', () => {
    assert.equal(findBackupLines(`0 8 * * * ${COMMAND}`, COMMAND).length, 1);
    assert.equal(findBackupLines(`0\t8\t*\t*\t*\t${COMMAND}\t--flag\n`, COMMAND).length, 1);
  });

  test('обычное расписание читается и разрешено к изменению', () => {
    assert.deepEqual(describeSchedule(CRONTAB, COMMAND).schedule, {editable: true, reason: null, enabled: true, time: '08:00', days: 'daily'});
    assert.deepEqual(describeSchedule(`5 21 * * 1-5 ${COMMAND}\n`, COMMAND).schedule.days, [1, 2, 3, 4, 5]);
    assert.deepEqual(describeSchedule(`5 21 * * 7,3 ${COMMAND}\n`, COMMAND).schedule.days, [0, 3]);
    assert.equal(describeSchedule(`5 21 * * 0-6 ${COMMAND}\n`, COMMAND).schedule.days, 'daily');
    const off = describeSchedule(`${OFF_PREFIX}05 07 * * * ${COMMAND}\n`, COMMAND).schedule;
    assert.deepEqual([off.editable, off.enabled, off.time], [true, false, '07:05']);
  });

  test('сложное расписание не меняется, причина названа', () => {
    for (const fields of ['*/30 8 * * *', '0 8,20 * * *', '0 */6 * * *', '0 8 1 * *', '0 8 * 1 *', '0 8 * * mon', '0 8 * * 1-9', '60 8 * * *', '0 24 * * *', '0 8 * * 5-1']) {
      const {schedule, line} = describeSchedule(`${fields} ${COMMAND}\n`, COMMAND);
      assert.equal(schedule.editable, false, fields);
      assert.equal(line, null, fields);
      assert.ok(schedule.reason, fields);
      assert.equal(schedule.enabled, true, fields);
    }
    const named = describeSchedule(`@daily ${COMMAND}\n`, COMMAND).schedule;
    assert.deepEqual([named.editable, named.enabled], [false, true]);
    const twice = describeSchedule(`0 8 * * * ${COMMAND}\n${OFF_PREFIX}0 20 * * * ${COMMAND}\n`, COMMAND).schedule;
    assert.deepEqual([twice.editable, twice.enabled], [false, null]);
    assert.match(twice.reason ?? '', /несколько/);
  });

  test('дни недели: списки, диапазоны, воскресенье как 0 и 7', () => {
    assert.equal(parseDays('*'), 'daily');
    assert.deepEqual(parseDays('1,3,5'), [1, 3, 5]);
    assert.deepEqual(parseDays('6-7'), [0, 6]);
    assert.equal(parseDays('1-5,0,6'), 'daily');
    for (const bad of ['', 'mon', '8', '1-', '*/2', '1,,2', '-1']) assert.equal(parseDays(bad), null, bad);
  });

  test('запрос из приложения проверяется', () => {
    assert.deepEqual(cleanChange({enabled: true, time: '08:00', days: 'daily'}), {enabled: true, time: '08:00', days: 'daily'});
    assert.deepEqual(cleanChange({enabled: false, time: '23:59', days: [5, 1]}), {enabled: false, time: '23:59', days: [1, 5]});
    assert.equal(cleanChange({enabled: true, time: '00:00', days: [0, 1, 2, 3, 4, 5, 6]})?.days, 'daily');
    for (const bad of [
      null, 'x', {},
      {enabled: 'yes', time: '08:00', days: 'daily'},
      {enabled: true, time: '8:00', days: 'daily'},
      {enabled: true, time: '24:00', days: 'daily'},
      {enabled: true, time: '08:60', days: 'daily'},
      {enabled: true, time: '08:00\n* * * * * rm', days: 'daily'},
      {enabled: true, time: '08:00', days: []},
      {enabled: true, time: '08:00', days: [7]},
      {enabled: true, time: '08:00', days: [1, 1]},
      {enabled: true, time: '08:00', days: ['1']},
      {enabled: true, time: '08:00', days: [1.5]},
      {enabled: true, time: '08:00', days: 'weekly'},
      {enabled: true, time: '08:00', days: '1; reboot'},
    ]) {
      assert.equal(cleanChange(bad), null, JSON.stringify(bad));
    }
  });

  test('меняется одна строка, остальное — байт в байт, перевод строки в конце сохраняется', () => {
    const {line} = describeSchedule(CRONTAB, COMMAND);
    assert.ok(line);
    const after = rewriteSchedule(CRONTAB, line, {enabled: true, time: '21:30', days: [1, 3, 5]});
    const was = CRONTAB.split('\n');
    const now = after.split('\n');
    assert.equal(now.length, was.length);
    now.forEach((text, index) => {
      if (index !== BACKUP_INDEX) assert.equal(text, was[index]);
    });
    assert.equal(now[BACKUP_INDEX], `30 21 * * 1,3,5 ${COMMAND} >> /var/log/backups/backup.log 2>&1`);
    assert.ok(after.endsWith('2>&1\n'));
    assert.ok(onlyScheduleChanged(CRONTAB, after, COMMAND));

    const noNewline = `0 8 * * * ${COMMAND}`;
    const rewritten = rewriteSchedule(noNewline, describeSchedule(noNewline, COMMAND).line!, {enabled: true, time: '09:00', days: 'daily'});
    assert.equal(rewritten, `0 9 * * * ${COMMAND}`);
  });

  test('выключение ставит метку, включение снимает её и возвращает исходный текст', () => {
    const {line} = describeSchedule(CRONTAB, COMMAND);
    const off = rewriteSchedule(CRONTAB, line!, {enabled: false, time: '08:00', days: 'daily'});
    assert.equal(off.split('\n')[BACKUP_INDEX], `${OFF_PREFIX}0 8 * * * ${COMMAND} >> /var/log/backups/backup.log 2>&1`);
    const described = describeSchedule(off, COMMAND);
    assert.deepEqual([described.schedule.editable, described.schedule.enabled, described.schedule.time], [true, false, '08:00']);
    assert.equal(rewriteSchedule(off, described.line!, {enabled: true, time: '08:00', days: 'daily'}), CRONTAB);
  });

  test('неизменившиеся поля, отступы и разделители остаются как были', () => {
    const odd = `  00\t08  *  *   1-5   ${COMMAND}   --flag  "a  b"\n`;
    const {line} = describeSchedule(odd, COMMAND);
    assert.equal(rewriteSchedule(odd, line!, {enabled: true, time: '08:00', days: [1, 2, 3, 4, 5]}), odd);
    assert.equal(
      rewriteSchedule(odd, line!, {enabled: false, time: '08:15', days: [1, 2, 3, 4, 5]}),
      `${OFF_PREFIX}  15\t08  *  *   1-5   ${COMMAND}   --flag  "a  b"\n`
    );
    assert.equal(
      rewriteSchedule(odd, line!, {enabled: true, time: '08:00', days: 'daily'}),
      `  00\t08  *  *   *   ${COMMAND}   --flag  "a  b"\n`
    );
  });

  test('проверка перед записью ловит лишние изменения', () => {
    const {line} = describeSchedule(CRONTAB, COMMAND);
    const good = rewriteSchedule(CRONTAB, line!, {enabled: true, time: '09:00', days: 'daily'});
    assert.ok(onlyScheduleChanged(CRONTAB, CRONTAB, COMMAND));
    assert.equal(onlyScheduleChanged(CRONTAB, good.replace('set-volume 70', 'set-volume 71'), COMMAND), false);
    assert.equal(onlyScheduleChanged(CRONTAB, good.replace('backup.log', 'other.log'), COMMAND), false);
    assert.equal(onlyScheduleChanged(CRONTAB, `${good}\n`, COMMAND), false);
    assert.equal(onlyScheduleChanged(CRONTAB, CRONTAB.replace('MAILTO=""', 'MAILTO="x"'), COMMAND), false);
  });

  test('запись: прежний crontab сохраняется в файл, новый перечитывается', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-crontab-'));
    try {
      const backupFile = path.join(dir, 'crontab.before-pi-control');
      const {state, runner} = fakeCrontab(CRONTAB);
      const schedule = await applySchedule({crontab: runner, command: COMMAND, backupFile, change: {enabled: true, time: '06:45', days: [0, 6]}});
      assert.deepEqual(schedule, {editable: true, reason: null, enabled: true, time: '06:45', days: [0, 6]});
      assert.equal(state.writes.length, 1);
      assert.equal(state.text.split('\n')[BACKUP_INDEX], `45 6 * * 0,6 ${COMMAND} >> /var/log/backups/backup.log 2>&1`);
      assert.equal(await readFile(backupFile, 'utf8'), CRONTAB);
      assert.equal((await stat(backupFile)).mode & 0o777, 0o600);

      // То же расписание ещё раз — писать нечего.
      await applySchedule({crontab: runner, command: COMMAND, backupFile, change: {enabled: true, time: '06:45', days: [0, 6]}});
      assert.equal(state.writes.length, 1);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('запись: несовпадение после записи возвращает прежний текст', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-crontab-'));
    try {
      const backupFile = path.join(dir, 'crontab.before-pi-control');
      const corrupt = fakeCrontab(CRONTAB, {corruptWrite: true});
      await assert.rejects(
        applySchedule({crontab: corrupt.runner, command: COMMAND, backupFile, change: {enabled: false, time: '08:00', days: 'daily'}}),
        (error) => error instanceof ScheduleError && error.status === 500 && /прежнее/.test(error.message)
      );
      assert.equal(corrupt.state.text, CRONTAB);
      assert.equal(corrupt.state.writes.length, 2);

      const failing = fakeCrontab(CRONTAB, {failWrite: true});
      await assert.rejects(
        applySchedule({crontab: failing.runner, command: COMMAND, backupFile, change: {enabled: false, time: '08:00', days: 'daily'}}),
        (error) => error instanceof ScheduleError && /bad minute/.test(error.message)
      );
      assert.equal(failing.state.text, CRONTAB);
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });

  test('запись: нередактируемое расписание и недоступная папка ничего не меняют', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-crontab-'));
    try {
      const complex = fakeCrontab(`0 8 1 * * ${COMMAND}\n`);
      await assert.rejects(
        applySchedule({crontab: complex.runner, command: COMMAND, backupFile: path.join(dir, 'b'), change: {enabled: false, time: '08:00', days: 'daily'}}),
        (error) => error instanceof ScheduleError && error.status === 409
      );
      assert.equal(complex.state.writes.length, 0);

      // Сохранить прежнее некуда (на месте папки — файл): crontab не трогаем.
      await writeFile(path.join(dir, 'file'), '');
      const blocked = fakeCrontab(CRONTAB);
      await assert.rejects(
        applySchedule({crontab: blocked.runner, command: COMMAND, backupFile: path.join(dir, 'file', 'b'), change: {enabled: false, time: '08:00', days: 'daily'}}),
        (error) => error instanceof ScheduleError && error.status === 500
      );
      assert.equal(blocked.state.writes.length, 0);

      const unreadable: CrontabRunner = {read: async () => { throw new Error('no crontab'); }, write: async () => assert.fail('писать нельзя')};
      await assert.rejects(applySchedule({crontab: unreadable, command: COMMAND, backupFile: path.join(dir, 'b'), change: {enabled: false, time: '08:00', days: 'daily'}}));
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
});

describe('копии: адреса', () => {
  test('имя копии для удаления и адрес в облаке', () => {
    for (const good of ['posho_backup_2026-12-23.tar.gz', 'supabase_pg_dumpall_2026-12-23.sql.gz', 'a.zip']) assert.ok(isDeletableName(good), good);
    for (const bad of ['../a.tar.gz', 'a/b.tar.gz', '.hidden.tar.gz', '-rf.tar.gz', 'a..tar.gz', 'a.txt', 'a b.tar.gz', 'a.tar.gz\n', '', 5, `${'a'.repeat(160)}.zip`]) {
      assert.equal(isDeletableName(bad), false, String(bad));
    }
    assert.equal(remotePath('drive-crypt:', 'a.zip'), 'drive-crypt:a.zip');
    assert.equal(remotePath('drive:backups', 'a.zip'), 'drive:backups/a.zip');
    assert.equal(remotePath('drive:backups/', 'a.zip'), 'drive:backups/a.zip');
  });

  test('удаление, настройки и расписание: права, проверки, занятость', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'pi-control-backups-'));
    const data = await mkdtemp(path.join(os.tmpdir(), 'pi-control-backups-data-'));
    try {
      await writeFile(path.join(dir, 'home_2026-12-23.tar.gz'), 'x');
      await writeFile(path.join(dir, 'home_2026-12-22.tar.gz'), 'x');
      await writeFile(path.join(dir, 'notes.txt'), 'не копия');
      await mkdir(path.join(dir, 'folder.tar.gz'));
      await writeFile(path.join(data, 'secret.tar.gz'), 'чужое');
      await symlink(path.join(data, 'secret.tar.gz'), path.join(dir, 'link.tar.gz'));

      const calls: string[][] = [];
      let remoteFiles = ['home_2026-12-23.tar.gz'];
      let release = () => {};
      const jobs = createJobStore(null);
      const crontab = fakeCrontab(CRONTAB);
      const settingsFile = path.join(data, 'backup-settings.env');
      const api = await serve(
        createBackupsModule({
          dir, command: COMMAND, remote: 'crypt:', quotaRemote: '', jobs, settingsFile,
          crontab: crontab.runner, crontabBackupFile: path.join(data, 'crontab.before-pi-control'),
          run: async (_command, args) => {
            calls.push(args);
            if (args[0] === 'lsjson') return JSON.stringify(remoteFiles.map((Name) => ({Name, Size: 1, ModTime: '2026-12-23T04:00:00Z'})));
            if (args[0] === 'deletefile') { remoteFiles = []; return ''; }
            return null;
          },
          task: () => new Promise((resolve) => { release = () => resolve('ok'); }),
        })
      );
      try {
        const info = await (await api.call('GET', '/')).json();
        assert.equal(info.canManage, true);
        assert.equal((await (await api.call('GET', '/', undefined, 'admin')).json()).canManage, false);

        // Удаление с сервера
        assert.equal((await api.call('DELETE', '/local/home_2026-12-23.tar.gz', undefined, 'admin')).status, 403);
        assert.equal((await api.call('DELETE', '/local/notes.txt')).status, 400);
        assert.equal((await api.call('DELETE', `/local/${encodeURIComponent('../secret.tar.gz')}`)).status, 400);
        assert.equal((await api.call('DELETE', '/local/missing_2026.tar.gz')).status, 404);
        assert.equal((await api.call('DELETE', '/local/folder.tar.gz')).status, 404);
        assert.notEqual((await api.call('DELETE', '/local/link.tar.gz')).status, 200);
        assert.equal(await readFile(path.join(data, 'secret.tar.gz'), 'utf8'), 'чужое');
        assert.equal((await api.call('DELETE', '/local/home_2026-12-23.tar.gz')).status, 200);
        assert.deepEqual((await readdir(dir)).sort(), ['folder.tar.gz', 'home_2026-12-22.tar.gz', 'link.tar.gz', 'notes.txt']);

        // Удаление из облака: в корзину, без --drive-use-trash=false, и только то, что есть в списке
        assert.equal((await api.call('DELETE', '/remote/home_2026-12-23.tar.gz', undefined, 'admin')).status, 403);
        assert.equal((await api.call('DELETE', '/remote/other_2026.tar.gz')).status, 404);
        assert.equal(calls.some((args) => args[0] === 'deletefile'), false);
        assert.equal((await api.call('DELETE', '/remote/home_2026-12-23.tar.gz')).status, 200);
        assert.deepEqual(calls.filter((args) => args[0] === 'deletefile'), [['deletefile', 'crypt:home_2026-12-23.tar.gz']]);
        assert.deepEqual((await (await api.call('GET', '/')).json()).remote, [], 'список в облаке перечитан');

        // Настройки
        assert.deepEqual(await (await api.call('GET', '/settings', undefined, 'admin')).json(), DEFAULT_SETTINGS);
        const wanted = {...DEFAULT_SETTINGS, keepDays: 7, exclude: ['/home/user/Видео']};
        assert.equal((await api.call('PUT', '/settings', wanted, 'admin')).status, 403);
        assert.equal((await api.call('PUT', '/settings', {...wanted, exclude: ['/a$(id)']})).status, 400);
        assert.equal((await api.call('PUT', '/settings', {...wanted, keepDays: 0})).status, 400);
        await assert.rejects(readFile(settingsFile), 'отклонённые настройки не записаны');
        assert.equal((await api.call('PUT', '/settings', wanted)).status, 200);
        assert.deepEqual(await (await api.call('GET', '/settings')).json(), wanted);
        assert.match(await readFile(settingsFile, 'utf8'), /^# Создано Pi Control\. Меняйте в приложении\.\nKEEP_DAYS=7\n/);

        // Расписание
        assert.deepEqual(await (await api.call('GET', '/schedule', undefined, 'admin')).json(), {editable: true, reason: null, enabled: true, time: '08:00', days: 'daily'});
        assert.equal((await api.call('PUT', '/schedule', {enabled: false, time: '08:00', days: 'daily'}, 'admin')).status, 403);
        assert.equal((await api.call('PUT', '/schedule', {enabled: false, time: '8', days: 'daily'})).status, 400);
        assert.equal(crontab.state.writes.length, 0);
        const off = await api.call('PUT', '/schedule', {enabled: false, time: '09:30', days: [1, 2, 3, 4, 5]});
        assert.deepEqual(await off.json(), {editable: true, reason: null, enabled: false, time: '09:30', days: [1, 2, 3, 4, 5]});
        assert.equal(crontab.state.text.split('\n')[BACKUP_INDEX], `${OFF_PREFIX}30 9 * * 1,2,3,4,5 ${COMMAND} >> /var/log/backups/backup.log 2>&1`);
        assert.equal(await readFile(path.join(data, 'crontab.before-pi-control'), 'utf8'), CRONTAB);

        // Пока идёт копирование, удалять нельзя
        remoteFiles = ['home_2026-12-22.tar.gz'];
        assert.equal((await api.call('POST', '/run')).status, 202);
        assert.equal((await api.call('DELETE', '/local/home_2026-12-22.tar.gz')).status, 409);
        assert.equal((await api.call('DELETE', '/remote/home_2026-12-22.tar.gz')).status, 409);
        release();
        assert.deepEqual(calls.filter((args) => args[0] === 'deletefile').length, 1);
        assert.ok((await readdir(dir)).includes('home_2026-12-22.tar.gz'));
      } finally {
        await api.close();
      }

      // Без crontab и файла настроек модуль ничего не меняет
      const bare = await serve(createBackupsModule({dir, command: COMMAND, remote: '', quotaRemote: '', jobs: createJobStore(null)}));
      try {
        assert.equal((await (await bare.call('GET', '/schedule')).json()).editable, false);
        assert.equal((await bare.call('PUT', '/schedule', {enabled: false, time: '08:00', days: 'daily'})).status, 409);
        assert.equal((await bare.call('PUT', '/settings', DEFAULT_SETTINGS)).status, 500);
        assert.equal((await bare.call('DELETE', '/remote/home_2026-12-22.tar.gz')).status, 404);
      } finally {
        await bare.close();
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
      await rm(data, {recursive: true, force: true});
    }
  });
});
