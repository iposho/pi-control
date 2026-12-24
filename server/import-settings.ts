/**
 * Раскладывает файл настроек, выгруженный из приложения, в папку данных этого сервера.
 *   node server/import-settings.ts pi-control-settings.json [--force]
 * Запускать при остановленном сервере. Без --force существующие файлы не перезаписываются.
 */
import {readFileSync} from 'node:fs';
import process from 'node:process';
import {unpackBundle} from './modules/transfer/index.ts';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
if (!file) {
  console.error('Укажите файл: node server/import-settings.ts pi-control-settings.json [--force]');
  process.exit(1);
}
try {
  const dataDir = process.env.DATA_DIR?.trim() || 'data';
  const result = unpackBundle(JSON.parse(readFileSync(file, 'utf8')), dataDir, args.includes('--force'));
  console.log(`Папка данных: ${dataDir}`);
  console.log(`Записано: ${result.written.length ? result.written.join(', ') : 'ничего'}`);
  if (result.kept.length) console.log(`Уже есть, не тронуты (перезаписать — с --force): ${result.kept.join(', ')}`);
  if (result.refused.length) console.log(`Незнакомые имена пропущены: ${result.refused.join(', ')}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
