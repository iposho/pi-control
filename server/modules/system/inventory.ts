import {execFile} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import os from 'node:os';
import type {InventorySection} from '../../../src/api/client.ts';

/** Запускает команду и возвращает её вывод; при ошибке — null. Подменяется в тестах. */
export type InfoRunner = (command: string, args: string[], timeoutMs?: number) => Promise<string | null>;

export const runInfo: InfoRunner = (command, args, timeoutMs = 10_000) =>
  new Promise((resolve) => {
    execFile(command, args, {timeout: timeoutMs}, (error, stdout) => resolve(error ? null : stdout));
  });

async function readText(file: string): Promise<string | null> {
  try {
    return (await readFile(file, 'utf8')).replace(/\0/g, '').trim();
  } catch {
    return null;
  }
}

/** Расшифровка `vcgencmd get_throttled`: просадки питания и троттлинг. */
export function describePower(output: string | null): string | null {
  const match = /throttled=0x([0-9a-f]+)/i.exec(output ?? '');
  if (!match) return null;
  const bits = parseInt(match[1], 16);
  if (bits === 0) return 'В норме, просадок не было';
  const now: string[] = [];
  if (bits & 0x1) now.push('низкое напряжение');
  if (bits & 0x2) now.push('частота ограничена');
  if (bits & 0x4) now.push('процессор замедлен');
  if (bits & 0x8) now.push('перегрев');
  if (now.length > 0) return `Сейчас: ${now.join(', ')}`;
  const past: string[] = [];
  if (bits & 0x10000) past.push('низкое напряжение');
  if (bits & 0x20000) past.push('ограничение частоты');
  if (bits & 0x40000) past.push('замедление процессора');
  if (bits & 0x80000) past.push('перегрев');
  return `С момента включения было: ${past.join(', ')}`;
}

/** Диски из `lsblk -dn -o NAME,SIZE,MODEL`; виртуальные (zram, loop) пропускаются. */
export function parseDisks(output: string | null): string[] {
  return (output ?? '')
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .filter(([name]) => name && !/^(zram|loop|ram)/.test(name))
    .map(([name, size, ...model]) => {
      const kind = name.startsWith('mmcblk') ? 'SD-карта' : model.join(' ') || name;
      return `${kind}, ${size.replace('.', ',').replace(/G$/, ' ГБ').replace(/T$/, ' ТБ').replace(/M$/, ' МБ')}`;
    });
}

/** Устройства из `lsusb` без хабов. */
export function parseUsb(output: string | null): string[] {
  return (output ?? '')
    .split('\n')
    .map((line) => /ID [0-9a-f]{4}:[0-9a-f]{4} (.+)$/i.exec(line.trim())?.[1]?.trim() ?? '')
    .filter((name) => name !== '' && !/\bhub\b/i.test(name));
}

function firstLine(text: string | null): string | null {
  return text?.split('\n')[0]?.trim() || null;
}

/** Сведения об оборудовании и программах Raspberry Pi. */
export async function readInventory(
  run: InfoRunner,
  appVersion: string
): Promise<InventorySection[]> {
  const [model, osRelease, throttled, firmware, disks, usb, docker, raspotify, pm2] =
    await Promise.all([
      readText('/proc/device-tree/model'),
      readText('/etc/os-release'),
      run('vcgencmd', ['get_throttled']),
      run('vcgencmd', ['version']),
      run('lsblk', ['-dn', '-o', 'NAME,SIZE,MODEL']),
      run('lsusb', []),
      run('docker', ['version', '--format', '{{.Server.Version}}']),
      run('dpkg-query', ['-W', '-f=${Version}', 'raspotify']),
      run('pm2', ['--version']),
    ]);

  const cpu = os.cpus();
  const item = (label: string, value: string | null | undefined) =>
    value ? [{label, value}] : [];

  const sections: InventorySection[] = [
    {
      title: 'Оборудование',
      items: [
        ...item('Модель', model),
        ...item('Процессор', cpu.length > 0 ? `${cpu.length} ядра, ${os.arch()}` : null),
        ...item('Память', `${(os.totalmem() / 1024 ** 3).toFixed(1).replace('.', ',')} ГБ`),
        ...parseDisks(disks).flatMap((disk) => item('Накопитель', disk)),
        ...item('Питание', describePower(throttled)),
        ...item('Прошивка', firstLine(firmware)),
      ],
    },
    {
      title: 'USB-устройства',
      items: parseUsb(usb).map((name, index) => ({label: `Устройство ${index + 1}`, value: name})),
    },
    {
      title: 'Программы',
      items: [
        ...item('Система', /^PRETTY_NAME="?([^"\n]+)"?/m.exec(osRelease ?? '')?.[1]),
        ...item('Ядро', `${os.type()} ${os.release()}`),
        ...item('Pi Control', appVersion),
        ...item('Node.js', process.version.replace(/^v/, '')),
        ...item('Docker', firstLine(docker)),
        ...item('pm2', firstLine(pm2)),
        ...item('Raspotify', firstLine(raspotify)?.split('~')[0]),
      ],
    },
  ];
  return sections.filter((section) => section.items.length > 0);
}
