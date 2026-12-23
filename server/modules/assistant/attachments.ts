import type Anthropic from '@anthropic-ai/sdk';

type Block = Anthropic.Beta.BetaContentBlockParam;

const IMAGES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const TEXT_NAME = /\.(txt|md|log|json|ya?ml|toml|ini|conf|cfg|csv|tsv|xml|html?|css|jsx?|tsx?|mjs|py|sh|sql|env\.example|service|dockerfile)$/i;
const MAX_FILES = 6;
const MAX_BINARY = 5 * 1024 * 1024;
const MAX_TEXT = 300 * 1024;

export type Built =
  | {error: string}
  | {content: Block[]; text: string; names: string[]; title: string};

/** Собирает сообщение для модели из текста и вложений: картинки, PDF и текстовые файлы. */
export function buildContent(rawText: unknown, rawAttachments: unknown): Built {
  const text = typeof rawText === 'string' ? rawText.trim() : '';
  const attachments = rawAttachments === undefined ? [] : rawAttachments;
  if (!Array.isArray(attachments) || attachments.length > MAX_FILES) {
    return {error: `Вложений может быть не больше ${MAX_FILES}`};
  }
  if (text.length > 8000) return {error: 'Сообщение длиннее 8000 символов'};
  if (!text && attachments.length === 0) return {error: 'Пустое сообщение'};

  const content: Block[] = [];
  const names: string[] = [];
  for (const raw of attachments as {name?: unknown; mediaType?: unknown; data?: unknown}[]) {
    const name = typeof raw?.name === 'string' ? raw.name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 120) || 'файл' : 'файл';
    const mediaType = typeof raw?.mediaType === 'string' ? raw.mediaType.toLowerCase().split(';')[0] : '';
    const data = typeof raw?.data === 'string' ? raw.data : '';
    if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return {error: `«${name}»: файл передан с ошибкой`};
    const bytes = Math.floor((data.length * 3) / 4);
    if (IMAGES.has(mediaType)) {
      if (bytes > MAX_BINARY) return {error: `«${name}»: картинка больше 5 МБ`};
      content.push({
        type: 'image',
        source: {type: 'base64', media_type: mediaType as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data},
      });
    } else if (mediaType === 'application/pdf') {
      if (bytes > MAX_BINARY) return {error: `«${name}»: PDF больше 5 МБ`};
      content.push({type: 'document', source: {type: 'base64', media_type: 'application/pdf', data}, title: name});
    } else if (mediaType.startsWith('text/') || mediaType === 'application/json' || TEXT_NAME.test(name)) {
      if (bytes > MAX_TEXT) return {error: `«${name}»: текстовый файл больше 300 КБ`};
      const body = Buffer.from(data, 'base64').toString('utf8');
      if (body.includes('\u0000')) return {error: `«${name}»: это не текстовый файл`};
      content.push({type: 'text', text: `Файл «${name}»:\n\n${body}`});
    } else {
      return {error: `«${name}»: такой тип файла не поддерживается. Подходят картинки, PDF и текстовые файлы`};
    }
    names.push(name);
  }
  // Вложения идут перед вопросом: так модель лучше с ними работает.
  if (text) content.push({type: 'text', text});
  const title = (text || names.join(', ')).replace(/\s+/g, ' ').slice(0, 60);
  return {content, text, names, title};
}
