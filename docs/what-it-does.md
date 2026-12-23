# What shiftbook does on your computer

Everything runs locally as your user, in Node.js, without any package from others. Nothing is sent anywhere: there is no network code in it.
A failure of shiftbook never stops a session: if a hook breaks, Claude Code goes on as if it were not there.

## Hooks

One process per event. Measured on one Windows computer: 70-190 ms, depending on how busy it is; starting Node.js alone takes 60-120 ms of that.

| Event | Part (switch) | Reads | May do |
|---|---|---|---|
| Session starts | hand-over | the note you left with `/shiftbook:handover` | give it to the new session, once |
| | order (`order`) | your open order | give its text to the new session |
| | return (`messages`) | numbers that Claude Code passes | tell you what an old session costs to reopen |
| | upkeep, in the background | transcripts of the last 45 days | update sizes and counts |
| You type `/shiftbook:handover` or `/shiftbook:order` | | this session's transcript; the draft of the order | write the note; confirm, show, prove or close an order |
| Before a tool runs | limits (`order`) | the file path or command | **refuse** an edit or command outside the limits of an order you confirmed |
| | three lines (`repeat`) | the end of the transcript | **refuse** the first edit under an order, once, until Claude has said what it will do |
| | waits (`guard`) | the end of the transcript | shorten the time limit of a command that only waits |
| After each request | bell (`bell`) | the calls and their output | add a few lines for Claude: stop, sum up, ask |
| | budget (`order`) | the end of the transcript | the same, when the budget of the order is reached |
| Subagent starts | waits (`guard`) | the end of the newest subagent transcript | tell it how long its cache lasts |
| Claude stops | acceptance (`accept`) | your project files, through git | **run the proof commands** of your order; send a failed "done" back once per message of yours |
| | second try (`retry`) | the end of the transcript | show you what a fresh session would cost. It starts nothing |
| | new session (`messages`) | the end of the transcript | tell you when a new session would pay |

Switch a part off with `shiftbook off <switch>`, on with `shiftbook on <switch>`. `shiftbook on` lists them.

It never approves anything for you, never changes model or effort, and never edits a conversation.

## Commands that run without a permission prompt

Proof commands. When you confirm an order, you allow shiftbook to run its proof commands in this project each time Claude says that the work is
done, **without asking you again** and outside of Claude Code's permission rules and sandbox. The confirmation lists them; read it as you would read a script.
They come only from the text you confirmed. A later change of the file does not count until you confirm it again.

But a command such as `npm test` runs whatever the project's scripts and tests contain at that moment, and Claude may have written them.
If you would not let Claude run the tests of this project unasked, do not name them in an order.

## What an accepted proof does not show

shiftbook takes the exit code of the check itself instead of the agent's word. That stops careless mistakes. It does not stop an agent that wants to deceive:

- It can write a weak test or make the code fit the test. You are told when a test that existed was changed, deleted or skipped, and when the
  proof file itself was written after you confirmed the order. You have to look; the order still counts as accepted.
- It can change what git ignores, for example `node_modules` or `.env`, or a program on your PATH. That is not noticed.
- It runs as the same user as shiftbook, so it could forge shiftbook's own files. The direct ways are refused, others are possible.
- It can say that the work is not finished. Then nothing may run, and you see the last known state.

"Changed outside the limits" means changed by anyone since you confirmed the order: Claude, you or another session.
"Never: ..." lines in words are passed on to Claude, but nothing checks them. Limits for commands compare the words of a command; a script that does the same is not seen.

## What is stored

In `~/.claude/shiftbook` (or `SHIFTBOOK_HOME`):

| | Contents |
|---|---|
| `ledger/`, `learned.json` | token counts, sizes, times, names of tools and skills, hashes of file paths. No text of messages |
| `bell/` | counters and hashes for each conversation, deleted after a week |
| `sessions/` | whether a session has already heard an advice |
| `orders/` | the orders you confirmed, results, and **the full output of the last five proof runs of each**, which may contain what your tests print |
| `handover/` | a hand-over that waits for its session (removed when used), and **your own messages in full** next to it, deleted after 7 days; obvious secrets are replaced |
| `config.json`, `where.json`, `statusline.mjs` | switches, and where the status line finds the program |
| `changes.json`, `backups/` | what was changed in your settings, and copies from before |

In a project: `.shiftbook/orders/` with your drafts, hidden from git by its own `.gitignore`. Settings files are changed only by `setup --write`
and `light --write`, which first show the change.

## Remove it

```text
shiftbook uninstall --write          takes back every change to settings and deletes the data above, except the backups
claude plugin uninstall shiftbook    removes the hooks
```

Then delete `.shiftbook` in your projects if you want the drafts gone too.
