# shiftbook

![shiftbook: ясные поручения, доказанная работа и экономия](docs/cover.svg)

[English](README.md) | Русский

**Ясное поручение на входе, доказанная работа на выходе, и не платить дважды за один и тот же разговор. Плагин для Claude Code.**

На корабле одна уставшая команда не стоит на палубе весь рейс. Есть приказ на вахту, колокол на случай беды, проверка перед сменой и
журнал для следующих. shiftbook переносит это в работу с ИИ:

| | Что происходит |
|---|---|
| **Поручение** | Вы договариваетесь о цели, границах и доказательстве готовности, на одной странице. Правки за границами не проходят. |
| **Колокол** | Claude ходит по кругу? Он получает указание остановиться, подвести итог и спросить вас. |
| **Приёмка** | Claude говорит «готово»? shiftbook сам запускает проверку. Ложное «готово» один раз возвращается на доработку. |
| **Передача смены** | Задача закончена, а разговор длинный? Вы узнаете, когда новая сессия дешевле, и она начнёт с фактов. |
| **Экономия** | Ожидания, из-за которых пропадает кэш, становятся короче. Видно, что загружается при каждом старте и ни разу не нужно. |

Мелкие задачи идут как раньше: без поручения ничего не запрещается и никакие проверки не запускаются.

## Начало

Нужен Node.js 20 или новее. В Claude Code:

```text
/plugin marketplace add cacawaca/shiftbook
/plugin install shiftbook@shiftbook
```

Посмотрите, что это дало бы вам. Команда только читает, и только на вашем компьютере:

```text
npx github:cacawaca/shiftbook hello
```

`npx github:cacawaca/shiftbook setup` покажет, что добавится (строка состояния и однократное чтение истории, чтобы советы подходили именно вам),
`setup --write` выполнит это. Любая часть отключается: `shiftbook off bell`.
(В терминале `shiftbook` на этой странице означает `npx github:cacawaca/shiftbook`.)

## Поручение

Напишите `/shiftbook:order в экспорте сохраняются умлауты`. Claude коротко осмотрится и составит одну страницу. Писать её можно и по-русски:

```markdown
# Order: Умлауты в экспорте

## Цель
CSV, открытый в Excel, правильно показывает ä, ö, ü.

## Границы
- менять только: src/export/**, test/**
- не запускать: npm publish

## Доказательство
- `npm test` -> exit 0
- на глаз: открыть sample.csv в Excel

## Спросить
- если придётся менять формат файла

## Бюджет
- $5
```

Поправьте, что нужно, и введите `/shiftbook:order accept`. Подтвердить можете только вы: скриптам и агентам это запрещено. Дальше:

1. Claude сначала тремя строками повторяет, что сделает, чего не сделает и чем это докажет. Недоразумение видно до первой правки.
2. Правка вне `src/export` и `test` не проходит. Claude видит причину и должен спросить вас.
3. Когда Claude говорит, что закончил, shiftbook запускает `npm test` и смотрит на код выхода и вывод, а не на слова:

```text
Order "Умлауты в экспорте": failed
  `npm test` returned 0, but it ran no tests
```

Проверку, которая может скрыть ошибку (`npm test | tail`, `|| true`), в поручение вписать нельзя. Вы узнаете, если по дороге тесты удалили,
пропустили или изменили. Если проверка не прошла и после исправления, вы увидите, сколько стоит новая сессия и сколько продолжение этой.

`shiftbook report` показывает, сколько стоило каждое поручение и сколько попыток заняло.

## Передача смены

Каждый запрос заново отправляет весь разговор. Введите `/shiftbook:handover [что дальше]`, потом `/clear`, и новая сессия начнёт с записки
не больше чем на 3 тысячи токенов:

- о чём вы просили, вашими словами и по порядку; полный текст лежит в файле рядом
- какие команды, субагенты и таймеры ещё работали и где их вывод
- открытые задачи, изменённые файлы, последний результат каждой проверки
- пока кэш тёплый, один абзац от Claude: почему решили так, что отвергли, что дальше

Данные вами разрешения передаются только как история: новой сессии сказано спросить снова. Секреты известных форматов вырезаются.

### Замеры

Три тестовых проекта по восемь шагов, модель Sonnet 5.5. После первой половины работа шла дальше в той же сессии или в новой, по 12 запусков:

| Вторая половина | Сохранились решения, о которых только говорили | Успешные запуски | Стоимость |
|---|---|---|---|
| в той же сессии | 47 из 48 | 10 из 12 | точка отсчёта |
| **в новой сессии с этой запиской** | **48 из 48** | **12 из 12** | примерно та же (+4%, от -11% до +21%) |
| в новой сессии, где есть только проект | 32 из 48 | 5 из 12 | примерно та же (-4%, от -19% до +14%) |

Записка сохраняет то, чего не видно в коде. **Денег она здесь не сэкономила**: разговор был коротким (55 тысяч токенов), а его кэш ещё тёплым. Дорого обходится
позднее возвращение: один маленький запрос в этом разговоре стоил $0,188 с остывшим кэшем и $0,005 с тёплым. По этим числам новая сессия после долгого перерыва
обошлась бы примерно на 20% дешевле, но это расчёт, а не замер. Более длинные разговоры, другие модели и другие виды задач не проверялись, а цитирование ваших
сообщений это как раз то, что такой тест поощряет сильнее всего. Более сжатый язык записки, телеграфный стиль, ничего не сэкономил.

## Экономия

```text
$ shiftbook now
Context: 323k tokens. All of it is sent again with every request.
Cache: expired. The next request writes it again: $2.58.
A new session from a hand-over: $0.82 once, then $0.048 less per request. Pays back at once.
```

```text
$ shiftbook light
  loaded           tokens  starts  used    cost
  tool Artifact     18014      14     0   $6.54  turn off
  plugin slides       848      14     0   $0.31  turn off
  server database     361      14   179   $0.13
```

(История в примерах выдуманная.) `light --write` записывает настройки в этот проект, `--undo` убирает их. `shiftbook bill` показывает, на что ушли деньги.

**Сколько это?** На вашей истории ответит `hello`. На истории автора, 41 сессия за 30 дней, это около 4% цены по прайсу, и намного больше в одной
необычной сессии, где субагенты ждали часами. Это не те 60%, которые обещают некоторые инструменты: видимые ответы модели, которые они сокращают, там
составили 0,4% расходов. Главное в shiftbook то, что работа действительно сделана, а экономия идёт в придачу.

## Ограничения

- Агента, который хочет обмануть, он не остановит: слабый тест пройдёт. Чего не доказывает принятая работа: [docs/what-it-does.md](docs/what-it-does.md) (на английском).
- После подтверждения поручения его проверки запускаются **без нового вопроса**, в обход правил разрешений Claude Code. Читайте их, как читали бы скрипт.
- Словесное «никогда: ...» передаётся Claude, но не проверяется. Запрет команд сравнивает слова; скрипт, который делает то же самое, не виден.
- Доллары считаются по [прайсу](https://platform.claude.com/docs/en/about-claude/pricing) от 22 декабря 2026 года. Как подписка учитывает токены из кэша, не опубликовано, поэтому обещаний о вашем лимите здесь нет.
- «Задача закончена» и «что новой сессии придётся перечитать» это оценки по вашей истории.
- Просмотрите записку, прежде чем кому-то её отправить. `claude -p`, запущенный внутри работающей сессии, может забрать записку, предназначенную вам.
- На каждый вызов инструмента запускается Node.js (около 0,1 с). Если хук сломается, сессия продолжится без него.

Всё остаётся на вашем компьютере, сетевого кода нет. Каждый хук, что он читает, что может запретить и что хранится:
[docs/what-it-does.md](docs/what-it-does.md). `shiftbook uninstall --write` отменяет все изменения.

Со встроенными `/usage`, `/context` и `/compact` он дружит: `/compact` нужен, чтобы остаться в той же задаче, передача смены, чтобы начать следующую.

## Лицензия

<!-- family -->
## Другие инструменты

Маленькие, без зависимостей, каждый делает одно дело.

| | |
| :- | :- |
| **Экономия токенов** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Дизайн** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Безопасность** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Код и агенты** | [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Разработка ИИ-приложений** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Тексты и данные** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

MIT
