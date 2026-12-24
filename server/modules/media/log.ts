import {MediaError} from './player.ts';
import type {CommandRunner} from './player.ts';

/** Сколько последних строк журнала показывать. */
export const LOG_LINES = 50;

// Имя службы и число строк зашиты: из запроса в команду ничего не попадает.
const JOURNAL_ARGS = ['-u', 'raspotify', '-n', String(LOG_LINES), '--no-pager', '-o', 'short-iso'];

const SECRET_WORDS =
  'password|passwd|secret|token|api[_-]?key|access[_-]?key|authorization|credentials?|cookie|username|user';

/**
 * Убирает из строки всё похожее на ключ или учётную запись: плеер пишет в журнал,
 * под кем вошёл, а при сбоях — адреса с параметрами и заголовки.
 */
export function redact(line: string): string {
  return (
    line
      // «Authenticated as 'имя'» — имя учётной записи Spotify.
      .replace(/(authenticated as\s+)(['"]?)[^'"\s]+\2/gi, '$1$2…$2')
      .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 …')
      .replace(new RegExp(`\\b(${SECRET_WORDS})(["']?\\s*[=:]\\s*)("[^"]*"|'[^']*'|[^\\s,;&]+)`, 'gi'), '$1$2…')
      // Параметры адреса: в них бывают токены.
      .replace(/(https?:\/\/[^\s?"'<>]+)\?[^\s"'<>]*/gi, '$1?…')
      // Длинная строка из букв и цифр — почти наверняка ключ. Номера треков Spotify короче.
      .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, '…')
  );
}

// «2026-12-24T13:47:22+0400 имя-сервера librespot[1234]: [2026-12-24T09:47:22Z INFO librespot_core::session] текст»
const JOURNAL_LINE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2}:\d{2})\S*\s+\S+\s+[^\s:]+:\s?(.*)$/;
const LIBRESPOT_PREFIX = /^\[\S+\s+([A-Z]+)\s+[^\]]*\]\s*/;

/**
 * Укорачивает строку журнала до «24.12 13:47:22 текст»: имя сервера, номер процесса
 * и второе время от самого плеера на телефоне только мешают. Уровень остаётся, если это не INFO.
 */
export function formatLogLine(raw: string): string {
  const match = JOURNAL_LINE.exec(raw);
  if (!match) return redact(raw.trim());
  const [, , month, day, time, rest] = match;
  const message = rest.replace(LIBRESPOT_PREFIX, (_prefix, level: string) => (level === 'INFO' ? '' : `${level} `));
  return redact(`${day}.${month} ${time} ${message}`);
}

/** Разбирает вывод journalctl: служебные строки («-- No entries --», «-- Boot … --») отбрасываются. */
export function parsePlayerLog(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0 && !line.startsWith('-- '))
    .slice(-LOG_LINES)
    .map(formatLogLine);
}

/** Последние строки журнала плеера. Команда запускается без оболочки и с ограничением по времени. */
export async function readPlayerLog(run: CommandRunner): Promise<string[]> {
  const result = await run('journalctl', JOURNAL_ARGS);
  if (!result.ok) throw new MediaError('journalctl завершился с ошибкой');
  return parsePlayerLog(result.stdout);
}
