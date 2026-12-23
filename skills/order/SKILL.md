---
name: order
description: Write an order for a larger task, with limits and a proof of done, and confirm, show, prove or close it
argument-hint: "<what you want done> | accept | show | prove | close"
disable-model-invocation: true
---

The user typed `/shiftbook:order $ARGUMENTS`.

If that is `accept`, the confirmed order is in your context: carry it out now, beginning with the three short lines it asks for.

Otherwise draft an order for this task. Do not change any project file and do not start the work.

1. Look only at what you need to name real paths and a real check command. Three or four calls are usually enough.
2. Write one file, `.shiftbook/orders/<short-name>.md`, in this form. Leave out lines that would say nothing. Keep it under 25 lines.

```
# Order: <title>

## Goal
<what is true when this is finished, in one or two sentences>

## Limits
- change only: <paths or globs from the project root, separated by commas>
- never change: <paths>
- never run: <command>
- never: <anything else>

## Proof of done
- `<command>` -> exit 0
- by eye: <what only a person can judge>

## Stop and ask when
- <a decision the user has to make>

## Budget
- <$ amount, or "80 requests">
```

A proof command must fail when the work is wrong. It is one simple command, or several joined with `&&`: no pipes, no `||`, no `;`. `-> exit 0, prints "text", within 20 min` can say more. Write nothing else on such a line; what a program cannot check goes to `by eye`. If no such command exists yet, name the test file you will write under "change only".

3. Tell the user in a few lines what the order says, above all the proof commands, and that `/shiftbook:order accept` confirms it. Then stop. Only the user can confirm it.
