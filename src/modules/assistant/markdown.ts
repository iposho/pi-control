/**
 * Разбор ответа помощника: модель пишет простой Markdown, экран показывает абзацы и списки.
 * Здесь только разбор в дерево — без React и без HTML, поэтому вставить разметку в страницу нечем.
 * Ответ приходит по частям, так что незакрытые значки остаются обычным текстом и вёрстку не ломают.
 */

export type Inline =
  | {type: 'text'; text: string}
  | {type: 'bold'; children: Inline[]}
  | {type: 'em'; children: Inline[]}
  | {type: 'code'; text: string}
  /** bare — адрес пришёл без подписи: показывается укороченным и переносится только после «/». */
  | {type: 'link'; text: string; href: string; bare?: true};

export interface ListItem {
  inline: Inline[];
  /** Вложенный список — один уровень, глубже модель не пишет, а на телефоне и не поместится. */
  children?: ListBlock;
}

export interface ListBlock {
  type: 'list';
  ordered: boolean;
  /** С какого номера идёт нумерованный список. */
  start: number;
  items: ListItem[];
}

export type Block =
  | {type: 'paragraph'; inline: Inline[]}
  /** Заголовок любого уровня — просто жирная строка: в ответе на вопрос крупных заголовков не бывает. */
  | {type: 'heading'; inline: Inline[]}
  | ListBlock
  /** Блок кода и таблица: показываются как есть, моноширинным, с прокруткой внутри. */
  | {type: 'code'; text: string};

const INLINE =
  /`([^`\n]+)`|\*\*(?=\S)([^\n]+?)(?<=\S)\*\*|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()«»"']+)|(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]+?)(?<=[^\s*])\*(?![\p{L}\p{N}*])/gu;

/** Ссылки — только http и https: «javascript:» и прочее остаётся текстом. */
const safeHref = (href: string) => /^https?:\/\//i.test(href);

/** Адрес для показа: без «https://» и без косой черты в конце — они ничего не сообщают. */
export const displayUrl = (href: string): string => href.replace(/^https?:\/\//i, '').replace(/\/+$/, '');

/** Куски адреса, между которыми можно перенести строку: только после «/», а не посреди слова. */
export const urlPieces = (text: string): string[] => text.match(/[^/]*\/+|[^/]+$/g) ?? [text];

function pushText(out: Inline[], text: string) {
  if (!text) return;
  const last = out.at(-1);
  if (last?.type === 'text') last.text += text;
  else out.push({type: 'text', text});
}

export function parseInline(source: string, nested = false): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  for (const match of source.matchAll(INLINE)) {
    const index = match.index;
    pushText(out, source.slice(at, index));
    at = index + match[0].length;
    const [, code, bold, label, href, bare, em] = match;
    if (code !== undefined) {
      out.push({type: 'code', text: code});
    } else if (bold !== undefined) {
      // Жирное внутри жирного не разбираем — иначе «****» уводит в бесконечную вложенность.
      if (nested) pushText(out, match[0]);
      else out.push({type: 'bold', children: parseInline(bold, true)});
    } else if (label !== undefined && href !== undefined) {
      if (safeHref(href)) out.push({type: 'link', text: label, href});
      else pushText(out, label);
    } else if (bare !== undefined) {
      // Точка или запятая после адреса — это знак предложения, а не часть адреса.
      const clean = bare.replace(/[.,;:!?]+$/u, '');
      out.push({type: 'link', text: displayUrl(clean), href: clean, bare: true});
      pushText(out, bare.slice(clean.length));
    } else if (em !== undefined) {
      out.push({type: 'em', children: parseInline(em, true)});
    }
  }
  pushText(out, source.slice(at));
  return out;
}

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const TABLE = /^\s*\|.*\|\s*$/;

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];

  const flush = () => {
    if (paragraph.length > 0) blocks.push({type: 'paragraph', inline: parseInline(paragraph.join('\n'))});
    paragraph = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (FENCE.test(line)) {
      flush();
      const body: string[] = [];
      i += 1;
      // Пока ответ идёт, закрывающей строки ещё нет: тогда кодом считается всё до конца.
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i += 1;
      blocks.push({type: 'code', text: body.join('\n')});
      continue;
    }

    if (line.trim() === '') {
      flush();
      i += 1;
      continue;
    }

    // Линейку «---» не рисуем: линейки на экране разделяют вопросы, а не части ответа.
    if (RULE.test(line)) {
      flush();
      i += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({type: 'heading', inline: parseInline(heading[1])});
      i += 1;
      continue;
    }

    // Таблица в узкой колонке не помещается, поэтому остаётся текстом с прокруткой.
    if (TABLE.test(line) && i + 1 < lines.length && TABLE.test(lines[i + 1])) {
      flush();
      const body: string[] = [];
      while (i < lines.length && TABLE.test(lines[i])) body.push(lines[i++].trim());
      blocks.push({type: 'code', text: body.join('\n')});
      continue;
    }

    const first = ITEM.exec(line);
    if (first) {
      flush();
      const base = first[1].length;
      const ordered = /\d/.test(first[2]);
      const list: ListBlock = {type: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, items: []};
      // Строки пункта копятся и разбираются целиком: значок может закрыться на следующей строке.
      const texts: string[][] = [];
      const nestedTexts: string[][][] = [];
      while (i < lines.length) {
        const current = lines[i];
        if (current.trim() === '') {
          // Пустая строка между пунктами список не рвёт, если дальше снова пункт.
          const next = lines[i + 1];
          if (next !== undefined && ITEM.test(next)) {
            i += 1;
            continue;
          }
          break;
        }
        if (FENCE.test(current) || HEADING.test(current) || RULE.test(current)) break;
        const item = ITEM.exec(current);
        if (item) {
          const deep = item[1].length >= base + 2 && list.items.length > 0;
          // Нумерация после тире (и наоборот) на том же уровне — это уже другой список.
          if (!deep && list.items.length > 0 && /\d/.test(item[2]) !== ordered) break;
          if (deep) {
            const parent = list.items.at(-1)!;
            const nestedOrdered = /\d/.test(item[2]);
            parent.children ??= {type: 'list', ordered: nestedOrdered, start: nestedOrdered ? Number.parseInt(item[2], 10) : 1, items: []};
            parent.children.items.push({inline: []});
            nestedTexts.at(-1)!.push([item[3]]);
          } else {
            list.items.push({inline: []});
            texts.push([item[3]]);
            nestedTexts.push([]);
          }
        } else if (/^\s+\S/.test(current)) {
          // Продолжение пункта с отступом — тот же пункт, а не новый абзац.
          const nested = nestedTexts.at(-1)!;
          (nested.length > 0 ? nested.at(-1)! : texts.at(-1)!).push(current.trim());
        } else {
          break;
        }
        i += 1;
      }
      list.items.forEach((item, index) => {
        item.inline = parseInline(texts[index].join('\n'));
        item.children?.items.forEach((child, childIndex) => {
          child.inline = parseInline(nestedTexts[index][childIndex].join('\n'));
        });
      });
      blocks.push(list);
      continue;
    }

    // Цитата «> » читается как обычный абзац.
    paragraph.push(line.replace(/^\s{0,3}>\s?/, '').trim());
    i += 1;
  }
  flush();
  return blocks;
}

/** Текст без разметки — для проверок и для мест, где оформление не нужно. */
export function plainText(inline: Inline[]): string {
  return inline
    .map((part) => (part.type === 'bold' || part.type === 'em' ? plainText(part.children) : part.text))
    .join('');
}
