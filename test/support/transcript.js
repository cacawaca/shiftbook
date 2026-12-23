import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A folder that is removed after the test. */
export function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shiftbook-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

let counter = 0;

/** Builds a synthetic Claude Code transcript whose usage follows the rules of the prompt cache. */
export class Transcript {
  constructor({ session = `s${++counter}`, cwd = '/work/shop', model = 'claude-opus-5-5', start = Date.now() - 6 * 3600_000, lifetime = '1h', first = 50_000, agent = null } = {}) {
    Object.assign(this, { session, cwd, model, time: start, lifetime, context: first, cached: 0, agent, lines: [], n: 0, requestAt: null });
  }

  push(entry) {
    this.lines.push({ sessionId: this.session, cwd: this.cwd, uuid: `${this.session}-${this.agent ?? ''}-${this.lines.length}`, timestamp: new Date(this.time).toISOString(), isSidechain: Boolean(this.agent), ...(this.agent && { agentId: this.agent }), ...entry });
    return this;
  }

  wait(ms) { this.time += ms; return this; }

  user(text, fields = {}) { this.context += Math.ceil(text.length / 4); return this.push({ type: 'user', message: { role: 'user', content: text }, ...fields }); }

  attachment(attachment) { return this.push({ type: 'attachment', attachment }); }

  /** One request with its answer. blocks: text strings or { name, input }. */
  answer(blocks = ['ok'], { output = 200, thinking = 0, stop } = {}) {
    this.wait(5000);
    const life = this.lifetime === '1h' ? 3600_000 : 300_000;
    const cold = this.requestAt === null || this.time - this.requestAt > life;
    const read = cold ? 0 : Math.min(this.cached, this.context);
    const written = this.context - read;
    const id = `msg-${this.session}-${this.agent ?? 'main'}-${this.n++}`;
    const usage = {
      input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: written, output_tokens: output, output_tokens_details: { thinking_tokens: thinking },
      cache_creation: { ephemeral_1h_input_tokens: this.lifetime === '1h' ? written : 0, ephemeral_5m_input_tokens: this.lifetime === '1h' ? 0 : written },
    };
    this.requestAt = this.time;
    this.cached = this.context;
    this.context += output;
    this.calls = [];
    const content = blocks.map((b, i) => {
      if (typeof b === 'string') return { type: 'text', text: b };
      const call = { type: 'tool_use', id: `${id}-${i}`, name: b.name, input: b.input ?? {} };
      this.calls.push(call);
      return call;
    });
    const reason = stop ?? (this.calls.length ? 'tool_use' : 'end_turn');
    // Claude Code stores every block as its own entry with the same message id.
    for (const block of content) this.push({ type: 'assistant', message: { id, role: 'assistant', model: this.model, content: [block], usage, stop_reason: reason } });
    return this;
  }

  results(texts = ['done'], { error = false } = {}) {
    this.calls.forEach((call, i) => {
      const text = texts[i] ?? texts[0];
      this.context += Math.ceil(text.length / 4);
      this.push({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call.id, content: text, is_error: error }] } });
    });
    return this;
  }

  tool(name, input, text = 'done', options) { return this.answer([{ name, input }]).results([text], options); }

  compact(to = 60_000) { this.context = to; this.cached = 0; return this.push({ type: 'system', subtype: 'compact_boundary' }); }

  toString() { return `${this.lines.map((l) => JSON.stringify(l)).join('\n')}\n`; }

  save(projects, folder = '-work-shop') {
    const path = this.agent ? join(projects, folder, this.session, 'subagents', `agent-${this.agent}.jsonl`) : join(projects, folder, `${this.session}.jsonl`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, this.toString());
    return path;
  }
}
