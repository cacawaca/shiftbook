/** Rough token count: 4 ASCII characters per token, 2.5 for other alphabets, 1 for CJK; runs of spaces count once. */
export function estimateTokens(text) {
  let ascii = 0;
  let other = 0;
  let cjk = 0;
  let space = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 32 || code === 9) {
      if (!space) ascii++;
      space = true;
      continue;
    }
    space = false;
    if (code < 0x80) ascii++;
    else if ((code >= 0x2e80 && code <= 0x9fff) || (code >= 0xac00 && code <= 0xd7af)) cjk++;
    else other++;
  }
  return Math.ceil(ascii / 4 + other / 2.5 + cjk);
}
