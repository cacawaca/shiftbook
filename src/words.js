export const dollars = (n) => (n >= 100 ? `$${Math.round(n)}` : n >= 0.095 || n === 0 ? `$${n.toFixed(2)}` : n >= 0.01 ? `$${n.toFixed(3)}` : 'under $0.01');
export const tokens = (n) => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
export const percent = (part, whole) => (whole ? `${(100 * part / whole).toFixed(part / whole < 0.1 ? 1 : 0)}%` : '0%');
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const minutes = (ms) => (ms >= 90 * 60_000 ? `${(ms / 3600_000).toFixed(1)} h` : `${Math.max(1, Math.round(ms / 60_000))} min`);
