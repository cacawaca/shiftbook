#!/usr/bin/env node
// Hooks run on every tool call, so they must not load the rest of the program.
const [name, ...args] = process.argv.slice(2);
if (name === 'hook') await (await import('../src/hooks.js')).runHook(args[0]);
else process.exitCode = await (await import('../src/cli.js')).main([name, ...args].filter((a) => a !== undefined));
