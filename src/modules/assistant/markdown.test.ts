import assert from 'node:assert/strict';
import {describe, test} from 'node:test';
import {SAMPLE_ANSWER} from './fixture.ts';
import {errorHint, groupItems, lookedLabel, lookedSentence} from './conversation.ts';
import {parseInline, parseMarkdown, plainText, urlPieces, type Block, type ListBlock} from './markdown.ts';
import {rate, usageSentence, usd} from './money.ts';

/** Неразрывные пробелы в ожиданиях писать неудобно — сравниваем с обычными. */
const plain = (text: string) => text.replace(/\u00a0/g, ' ');
const types = (blocks: Block[]) => blocks.map((block) => block.type);

describe('parseMarkdown', () => {
  test('абзацы разделяются пустой строкой, перенос внутри абзаца сохраняется', () => {
    const blocks = parseMarkdown('Первый.\nВторая строка.\n\nВторой.');
    assert.deepEqual(blocks, [
      {type: 'paragraph', inline: [{type: 'text', text: 'Первый.\nВторая строка.'}]},
      {type: 'paragraph', inline: [{type: 'text', text: 'Второй.'}]},
    ]);
  });

  test('маркированный и нумерованный списки', () => {
    const [bullets, numbers] = parseMarkdown('- раз\n* два\n\n3. три\n4) четыре') as ListBlock[];
    assert.equal(bullets.ordered, false);
    assert.deepEqual(bullets.items.map((item) => plainText(item.inline)), ['раз', 'два']);
    assert.equal(numbers.ordered, true);
    assert.equal(numbers.start, 3);
    assert.deepEqual(numbers.items.map((item) => plainText(item.inline)), ['три', 'четыре']);
  });

  test('вложенный список и продолжение пункта', () => {
    const [list] = parseMarkdown('1. Очистка:\n   - быстрая\n   - глубокая,\n     с образами\n2. Перезагрузка\n   без вопросов') as ListBlock[];
    assert.equal(list.items.length, 2);
    assert.deepEqual(list.items[0].children?.items.map((item) => plainText(item.inline)), ['быстрая', 'глубокая,\nс образами']);
    assert.equal(plainText(list.items[1].inline), 'Перезагрузка\nбез вопросов');
  });

  test('пустая строка между пунктами список не рвёт', () => {
    const blocks = parseMarkdown('- раз\n\n- два\n\nТекст');
    assert.deepEqual(types(blocks), ['list', 'paragraph']);
    assert.equal((blocks[0] as ListBlock).items.length, 2);
  });

  test('заголовок любого уровня — один вид блока, линейка пропадает', () => {
    const blocks = parseMarkdown('# Итог\n---\n### Подробности ##\nтекст');
    assert.deepEqual(types(blocks), ['heading', 'heading', 'paragraph']);
    assert.equal(blocks[1].type === 'heading' && plainText(blocks[1].inline), 'Подробности');
  });

  test('блок кода берётся как есть, разметка внутри не разбирается', () => {
    const blocks = parseMarkdown('До\n```bash\ndf -h **/**\n- не список\n```\nПосле');
    assert.deepEqual(blocks[1], {type: 'code', text: 'df -h **/**\n- не список'});
    assert.deepEqual(types(blocks), ['paragraph', 'code', 'paragraph']);
  });

  test('таблица остаётся текстом', () => {
    const blocks = parseMarkdown('| Имя | Память |\n| --- | --- |\n| n8n | 310 МБ |');
    assert.deepEqual(blocks, [{type: 'code', text: '| Имя | Память |\n| --- | --- |\n| n8n | 310 МБ |'}]);
  });

  test('ответ пришёл не целиком: незакрытые значки — текст, незакрытый код — код до конца', () => {
    assert.deepEqual(parseMarkdown('Это **важ'), [{type: 'paragraph', inline: [{type: 'text', text: 'Это **важ'}]}]);
    assert.deepEqual(parseMarkdown('Команда `df -'), [{type: 'paragraph', inline: [{type: 'text', text: 'Команда `df -'}]}]);
    assert.deepEqual(parseMarkdown('См. [док'), [{type: 'paragraph', inline: [{type: 'text', text: 'См. [док'}]}]);
    assert.deepEqual(parseMarkdown('Вот:\n```\ndf -h'), [
      {type: 'paragraph', inline: [{type: 'text', text: 'Вот:'}]},
      {type: 'code', text: 'df -h'},
    ]);
    // Обрыв в любом месте образца не роняет разбор.
    for (let cut = 0; cut <= SAMPLE_ANSWER.length; cut += 7) parseMarkdown(SAMPLE_ANSWER.slice(0, cut));
  });

  test('пустой ответ — ни одного блока', () => {
    assert.deepEqual(parseMarkdown(''), []);
    assert.deepEqual(parseMarkdown('\n\n  \n'), []);
  });
});

describe('parseInline', () => {
  test('жирное, код и курсив', () => {
    assert.deepEqual(parseInline('Нажмите **«Выполнить»**, это `apt` и *важно*.'), [
      {type: 'text', text: 'Нажмите '},
      {type: 'bold', children: [{type: 'text', text: '«Выполнить»'}]},
      {type: 'text', text: ', это '},
      {type: 'code', text: 'apt'},
      {type: 'text', text: ' и '},
      {type: 'em', children: [{type: 'text', text: 'важно'}]},
      {type: 'text', text: '.'},
    ]);
  });

  test('звёздочка в формуле и в маске файла — не курсив', () => {
    assert.deepEqual(parseInline('2*3*4 и *.log'), [{type: 'text', text: '2*3*4 и *.log'}]);
  });

  test('ссылки — только http и https, знак после адреса в адрес не входит', () => {
    assert.deepEqual(parseInline('[док](https://a.test/x) и https://b.test/y.'), [
      {type: 'link', text: 'док', href: 'https://a.test/x'},
      {type: 'text', text: ' и '},
      {type: 'link', text: 'b.test/y', href: 'https://b.test/y', bare: true},
      {type: 'text', text: '.'},
    ]);
    assert.deepEqual(parseInline('[нажми](javascript:alert(1))'), [{type: 'text', text: 'нажми)'}]);
    assert.deepEqual(parseInline('[файл](file:///etc/passwd)'), [{type: 'text', text: 'файл'}]);
  });
});

describe('голый адрес', () => {
  test('показывается без «https://» и косой черты в конце, переносится после «/»', () => {
    const [link, dot] = parseInline('https://docs.docker.com/reference/cli/df/.');
    assert.deepEqual(link, {type: 'link', text: 'docs.docker.com/reference/cli/df', href: 'https://docs.docker.com/reference/cli/df/', bare: true});
    assert.deepEqual(dot, {type: 'text', text: '.'});
    assert.deepEqual(urlPieces('docs.docker.com/reference/cli/df'), ['docs.docker.com/', 'reference/', 'cli/', 'df']);
    assert.deepEqual(urlPieces('a.test'), ['a.test']);
  });
});

describe('образец ответа', () => {
  test('разбирается в абзацы и списки, а не в стену текста', () => {
    const blocks = parseMarkdown(SAMPLE_ANSWER);
    assert.deepEqual(types(blocks), ['paragraph', 'paragraph', 'list', 'paragraph', 'list', 'paragraph', 'paragraph']);
    const read = blocks[2] as ListBlock;
    assert.equal(read.ordered, false);
    assert.equal(read.items.length, 4);
    const propose = blocks[4] as ListBlock;
    assert.equal(propose.ordered, false);
    assert.equal(propose.items.length, 3);
    assert.deepEqual(
      propose.items[1].children?.items.map((item) => plainText(item.inline).split(' — ')[0]),
      ['«Быстрая очистка»', '«Очистить Docker»', '«Глубокая очистка»']
    );
    const last = blocks[6] as {inline: {type: string; href?: string; text?: string; bare?: true}[]};
    const link = last.inline.find((part) => part.type === 'link');
    assert.equal(link?.href, 'https://docs.docker.com/reference/cli/docker/system/df/');
    assert.equal(link?.text, 'как Docker считает место');
    assert.equal(link?.bare, undefined);
  });

  test('следует правилам подсказки: без голых адресов, нумерации и блоков кода', () => {
    assert.doesNotMatch(SAMPLE_ANSWER, /\b(quick|deep|clean_disk)\b/);
    assert.doesNotMatch(SAMPLE_ANSWER, /^\s*\d+\. /m);
    assert.doesNotMatch(SAMPLE_ANSWER, /```/);
    assert.doesNotMatch(SAMPLE_ANSWER, /(?<!\()https?:\/\//);
  });
});

describe('деньги', () => {
  test('расход — до цента, доли цента словами, ноль без копеек', () => {
    assert.equal(plain(usd(0)), '0 $');
    assert.equal(plain(usd(0.001)), 'меньше 0,01 $');
    assert.equal(plain(usd(0.0049)), 'меньше 0,01 $');
    assert.equal(plain(usd(0.005)), '0,01 $');
    assert.equal(plain(usd(0.376)), '0,38 $');
    assert.equal(plain(usd(1234.5)), '1 234,50 $');
  });

  test('тариф — до трёх знаков', () => {
    assert.equal(plain(rate(0.075)), '0,075 $');
    assert.equal(plain(rate(3)), '3,00 $');
  });

  test('строка под полем ввода', () => {
    const base = {anthropicCostUsd: 0, creditUsd: 100, remainingUsd: 100, others: []};
    assert.equal(plain(usageSentence(base)), 'В этом месяце потрачено 0 $ из 100 $ кредита Anthropic');
    // Расход других провайдеров стоит отдельно и в кредит Anthropic не входит.
    assert.equal(
      plain(
        usageSentence({
          anthropicCostUsd: 3.2,
          creditUsd: 100,
          remainingUsd: 96.8,
          others: [{title: 'DeepSeek', monthCostUsd: 0.4}],
        })
      ),
      'В этом месяце потрачено 3,20 $ из 100 $ кредита Anthropic; отдельно: DeepSeek — 0,40 $'
    );
    assert.equal(
      plain(usageSentence({...base, anthropicCostUsd: 0.001, remainingUsd: null})),
      'В этом месяце у Anthropic потрачено меньше 0,01 $'
    );
  });
});

describe('служебные строки разговора', () => {
  const item = (id: string, kind: 'user' | 'assistant' | 'thinking' | 'tool', text: string) => ({id, kind, text});

  test('рассуждения и просмотры подряд собираются в одну строку', () => {
    const shown = groupItems([
      item('1', 'user', 'Что с диском?'),
      item('2', 'thinking', 'Надо посмотреть.'),
      item('3', 'tool', 'состояние сервера'),
      item('4', 'tool', 'контейнеры Docker'),
      item('5', 'tool', 'состояние сервера'),
      item('6', 'thinking', 'Теперь ясно.'),
      item('7', 'assistant', 'Свободно 21,4 ГБ.'),
    ]);
    assert.deepEqual(shown.map((entry) => entry.kind), ['user', 'service', 'assistant']);
    assert.deepEqual(shown[1], {kind: 'service', id: 'service-2', looked: ['состояние сервера', 'контейнеры Docker'], thinking: ['Надо посмотреть.', 'Теперь ясно.']});
    assert.equal(lookedSentence(['состояние сервера', 'контейнеры Docker']), 'Посмотрел состояние сервера, контейнеры Docker.');
    assert.equal(lookedSentence([]), null);
  });

  test('старые разговоры: описание инструмента превращается в короткую подпись', () => {
    assert.equal(lookedLabel('Все контейнеры Docker с состоянием, образом и временем работы'), 'контейнеры Docker');
    assert.equal(lookedLabel('Время работы, загрузка, память, температура процессора и место на диске Raspberry Pi'), 'состояние сервера');
    assert.equal(lookedLabel('журнал контейнера n8n'), 'журнал контейнера n8n');
    assert.equal(lookedLabel('Что-то новое про Docker'), 'что-то новое про Docker');
  });

  test('подсказка к ошибке: русская причина остаётся, чужой текст заменяется', () => {
    assert.equal(errorHint(new Error('Помощник ещё отвечает')), 'Помощник ещё отвечает');
    assert.equal(errorHint(new Error('Failed to fetch')), 'Проверьте связь с сервером и повторите');
    assert.equal(errorHint(null), 'Проверьте связь с сервером и повторите');
  });
});
