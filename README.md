# shiftbook

![shiftbook: Clear orders in, proven work out, no paying twice](docs/cover.svg)

English | [Русский](README.ru.md)

**Clear orders in, proven work out, and no paying twice for the same conversation. A plugin for Claude Code.**

A ship does not keep one tired crew on deck for the whole voyage. There is an order for the watch, a bell when something is wrong, a check
before the watch is relieved, and a logbook for the next one. shiftbook brings that to AI coding sessions:

| | What happens |
|---|---|
| **Order** | You agree on goal, limits and proof of done, on one page. Edits outside the limits are refused. |
| **Bell** | Claude goes round in circles? It is told to stop, sum up and ask you. |
| **Acceptance** | Claude says "done"? shiftbook runs the proof itself. A false "done" goes back once. |
| **Hand-over** | Task finished, conversation long? You hear when a fresh session is cheaper, and it starts with the facts. |
| **Economy** | Waits that lose the prompt cache get shorter. What loads at every start and is never used gets listed. |

Small tasks stay as they are: without an order, nothing is refused and no proof is run.

## Start

Needs Node.js 20 or newer. Inside Claude Code:

```text
/plugin marketplace add cacawaca/shiftbook
/plugin install shiftbook@shiftbook
```

Then see what it would have meant for you. This only reads, on your own computer:

```text
npx github:cacawaca/shiftbook hello
```

`npx github:cacawaca/shiftbook setup` shows what it would add (the status line, and your history read once so that the advice fits you);
`setup --write` does it. Every part has a switch: `shiftbook off bell`.
(In a terminal, `shiftbook` stands for `npx github:cacawaca/shiftbook` on this page.)

## An order

Type `/shiftbook:order the export keeps umlauts`. Claude looks around briefly and drafts one page:

```markdown
# Order: Export keeps umlauts

## Goal
A CSV export opened in Excel shows ä, ö, ü correctly.

## Limits
- change only: src/export/**, test/**
- never run: npm publish

## Proof of done
- `npm test` -> exit 0
- by eye: open sample.csv in Excel

## Stop and ask when
- the file format has to change

## Budget
- $5
```

Change what you like, then type `/shiftbook:order accept`. Only you can: scripts and agents are refused. Then:

1. Claude first repeats in three lines what it will do, what it will not do, and how it will be proven. You see a misunderstanding before the first edit.
2. An edit outside `src/export` or `test` is refused, with the reason, and Claude has to ask you.
3. When Claude says it is done, shiftbook runs `npm test`. It looks at the exit code and the output, not at Claude's word:

```text
Order "Export keeps umlauts": failed
  `npm test` returned 0, but it ran no tests
```

A proof that could hide a failure (`npm test | tail`, `|| true`) is not accepted in an order at all. You are told when tests were deleted, skipped or
changed on the way. If the proof fails again after a repair, you see what a fresh session would cost against going on here.

`shiftbook report` shows what each order cost and how many tries it took.

## Hand-over

Every request sends the whole conversation again. `/shiftbook:handover [next step]`, then `/clear`, and the new session starts with a note
of about 3k tokens at most:

- what you asked for, in your own words and in order; the full wording lies in a file next to it
- commands, subagents and timers that were still running, and where their output is
- open tasks, changed files, the last result of each check
- while the cache is warm, one paragraph by Claude: why things were decided, what was rejected, what is next

Permissions you gave are passed on as history; the new session is told to ask again. Secrets in common formats are removed.

### Measured

Three test projects, eight steps each, on Sonnet 5.5. After the first half the work went on in the same session or in a new one, 12 runs each:

| Second half with | Decisions kept that you only spoke about | Runs passed | Cost |
|---|---|---|---|
| the same session | 47 of 48 | 10 of 12 | baseline |
| **a new session and this hand-over** | **48 of 48** | **12 of 12** | about the same (+4%, between -11% and +21%) |
| a new session and nothing but the project | 32 of 48 | 5 of 12 | about the same (-4%, between -19% and +14%) |

So a hand-over keeps what the code does not show. **It did not save money here**: the conversation was short (55k tokens) and its cache still warm. What costs a
lot is coming back late: one small request on that conversation cost $0.188 with an expired cache and $0.005 with a warm one. From these numbers a new session after
a long break would have cost about 20% less, but that is calculated, not measured. Longer conversations, other models and other kinds of tasks were not
tested, and quoting your messages is what this test rewards most. A more compact language for the note, telegraph style, saved nothing.

## Economy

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

(Synthetic history.) `light --write` puts the settings into this project, `--undo` takes them back. `shiftbook bill` shows where the money went.

**How much is it?** `hello` answers for your own history. On the history of the author, 41 sessions in 30 days, it is about 4% of the list price, and in
one unusual session, whose subagents waited for hours, far more. That is not the 60% some tools promise: the visible answers of the model, which those shorten,
were 0.4% of the cost there. The main reason to use shiftbook is work that is really done; the saving comes on top.

## Limits

- It does not stop an agent that wants to deceive: a weak test passes. What an accepted proof does not show: [docs/what-it-does.md](docs/what-it-does.md).
- When you confirm an order, its proof commands run **without asking again**, outside Claude Code's permission rules. Read them as you would read a script.
- "Never: ..." in words is passed on to Claude, but not checked. Command limits compare words; a script that does the same is not seen.
- Dollars are [list prices](https://platform.claude.com/docs/en/about-claude/pricing) of 22 December 2026. How plans count cached tokens is not published, so nothing here is a promise about your limit.
- "Task finished" and "what a new session has to read again" are estimates from your history.
- Look at a hand-over before you share it. A `claude -p` started inside a running session can take a hand-over that was meant for you.
- Hooks start Node.js once per tool call (about 0.1 s). If a hook breaks, the session goes on without it.

Everything stays on your computer; there is no network code. Every hook, what it reads, what it may refuse and what is stored:
[docs/what-it-does.md](docs/what-it-does.md). `shiftbook uninstall --write` takes back every change.

Claude Code's own `/usage`, `/context` and `/compact` are good neighbours: use `/compact` to stay in the same task, a hand-over to begin the next one.

<!-- family -->
## More tools

Small, no dependencies, one job each.

| | |
| :- | :- |
| **Saving tokens** | [bigreads](https://github.com/cacawaca/bigreads) · [cachebreak](https://github.com/cacawaca/cachebreak) · [codeskim](https://github.com/cacawaca/codeskim) · [ctxbill](https://github.com/cacawaca/ctxbill) · [jsonslim](https://github.com/cacawaca/jsonslim) · [schemabrief](https://github.com/cacawaca/schemabrief) · [abbench](https://github.com/cacawaca/abbench) |
| **Design** | [a11ypeek](https://github.com/cacawaca/a11ypeek) · [contrastfix](https://github.com/cacawaca/contrastfix) · [darkgap](https://github.com/cacawaca/darkgap) · [design-direction](https://github.com/cacawaca/design-direction) · [huekit](https://github.com/cacawaca/huekit) · [offgrid](https://github.com/cacawaca/offgrid) · [sloplook](https://github.com/cacawaca/sloplook) · [spriteproof](https://github.com/cacawaca/spriteproof) |
| **Safety** | [hiddenink](https://github.com/cacawaca/hiddenink) · [redactpipe](https://github.com/cacawaca/redactpipe) · [skillguard](https://github.com/cacawaca/skillguard) · [staylane](https://github.com/cacawaca/staylane) |
| **Code and agents** | [agentsync](https://github.com/cacawaca/agentsync) · [diffdesk](https://github.com/cacawaca/diffdesk) · [envgap](https://github.com/cacawaca/envgap) · [ghostimport](https://github.com/cacawaca/ghostimport) · [handoff](https://github.com/cacawaca/handoff) · [lazyscan](https://github.com/cacawaca/lazyscan) · [realapi](https://github.com/cacawaca/realapi) · [truexit](https://github.com/cacawaca/truexit) · [winwise](https://github.com/cacawaca/winwise) |
| **Building AI apps** | [anytoken](https://github.com/cacawaca/anytoken) · [fakellm](https://github.com/cacawaca/fakellm) · [jsonmend](https://github.com/cacawaca/jsonmend) · [mcpcheck](https://github.com/cacawaca/mcpcheck) · [mdchunk](https://github.com/cacawaca/mdchunk) · [minieval](https://github.com/cacawaca/minieval) · [sturdyfetch](https://github.com/cacawaca/sturdyfetch) |
| **Text and data** | [csvpeek](https://github.com/cacawaca/csvpeek) · [deslop](https://github.com/cacawaca/deslop) · [i18ngap](https://github.com/cacawaca/i18ngap) · [keepaccents](https://github.com/cacawaca/keepaccents) · [readmeproof](https://github.com/cacawaca/readmeproof) · [texttraps](https://github.com/cacawaca/texttraps) · [srtcheck](https://github.com/cacawaca/srtcheck) |
<!-- /family -->

## License

MIT
