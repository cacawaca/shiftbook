const SECRET_NAME = String.raw`[\w.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)`;

const RULES = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[private key]'],
  [/\b(?:sk|pk|rk)[-_](?:ant-|proj-|live_|test_|or-)?[A-Za-z0-9_-]{16,}/g, '[key]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_[A-Za-z0-9]{30,}|hf_[A-Za-z0-9]{20,}|xox[abeoprs]-[\w-]{10,}|AIza[\w-]{30,}|(?:AKIA|ASIA)[A-Z0-9]{16}|\d{8,10}:AA[\w-]{30,})/g, '[key]'],
  [/\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]*/g, '[token]'],
  [/\b(authorization:\s*(?:(?:basic|bearer)\s+)?|bearer\s+)(?=[\w.~+/-]*\d)[\w.~+/-]{12,}=*/gi, '$1[secret]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s@/]+(?=@)/gi, '$1[secret]'],
  // name=value and "name": "value", but not name=$VARIABLE, name=<placeholder> or a function call
  [new RegExp(String.raw`(\b${SECRET_NAME}["']?\s*[=:]\s*["']?)(?![$<{[%*]|process\.|os\.|null\b|true\b|false\b|undefined\b)[^\s"',;()&]{6,}(?![\w(])`, 'gi'), '$1[secret]'],
  [new RegExp(String.raw`(--${SECRET_NAME}\s+["']?)(?![$<{-])[^\s"']{6,}`, 'gi'), '$1[secret]'],
];

/** Replaces obvious secrets. It knows common formats only, so the note still needs a look before it is shared. */
export function redact(text) {
  let count = 0;
  let out = text;
  for (const [re, replacement] of RULES) {
    out = out.replace(re, (match, prefix) => {
      if (/\[(?:key|token|secret|private key)\]/.test(match)) return match;
      count++;
      return replacement.replace('$1', typeof prefix === 'string' ? prefix : '');
    });
  }
  return { text: out, count };
}
