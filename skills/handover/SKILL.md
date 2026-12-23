---
name: handover
description: Write a hand-over for the next session of this project
argument-hint: "[quick] [what to do next]"
disable-model-invocation: true
---
If a note from shiftbook says that the facts of this session are saved, answer with one paragraph for your successor and nothing else. At most 150 words, no tools, no greeting, in the language the user writes in. The files, commands, user messages and running jobs are already listed, so write only what is not visible there:
- what the work is about now, if the user has changed direction
- decisions that were made and why, and what was tried and rejected
- what is half done, and the exact next step
- anything you are unsure about

What the user added, if anything: $ARGUMENTS

If there is no such note, tell the user in one sentence that hooks seem to be disabled, so nothing was saved, and that `shiftbook handover` in a terminal does the same. Do nothing else.
