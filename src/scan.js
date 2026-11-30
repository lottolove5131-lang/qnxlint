// Minimal C/C++ scanner: strips comments and string literals (keeping line
// numbers) and splits the text into top-level function bodies.

export function stripNoise(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && d === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      out += '  '; i += 2;
    } else if (c === '"' || c === "'") {
      const q = c;
      out += q; i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { out += ' '; i++; }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      out += q; i++;
    } else {
      out += c; i++;
    }
  }
  return out;
}

const NOT_FUNC = new Set(['if', 'for', 'while', 'switch', 'else', 'do', 'struct', 'union', 'enum', 'namespace', 'class', 'catch', 'sizeof']);

export function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

// Returns [{name, start, end, bodyStart, line}] for brace-delimited function definitions.
export function findFunctions(clean) {
  const funcs = [];
  let depth = 0;
  let i = 0;
  const n = clean.length;
  while (i < n) {
    const ch = clean[i];
    if (ch === '{' && depth === 0) {
      // look backwards for ')' then identifier
      let j = i - 1;
      while (j >= 0 && /\s/.test(clean[j])) j--;
      // allow trailing qualifiers like const / noexcept
      let k = j;
      let tail = clean.slice(Math.max(0, k - 20), k + 1);
      const q = tail.match(/(const|noexcept|override)\s*$/);
      if (q) { k -= q[0].length; while (k >= 0 && /\s/.test(clean[k])) k--; }
      if (clean[k] === ')') {
        let p = 1; let m = k - 1;
        while (m >= 0 && p > 0) { if (clean[m] === ')') p++; else if (clean[m] === '(') p--; m--; }
        let e = m; while (e >= 0 && /\s/.test(clean[e])) e--;
        let s = e; while (s >= 0 && /[A-Za-z0-9_:~]/.test(clean[s])) s--;
        const name = clean.slice(s + 1, e + 1);
        if (name && !NOT_FUNC.has(name)) {
          let d = 1; let x = i + 1;
          while (x < n && d > 0) { if (clean[x] === '{') d++; else if (clean[x] === '}') d--; x++; }
          funcs.push({ name, start: s + 1, bodyStart: i, end: x, line: lineOf(clean, s + 1) });
          i = x; continue;
        }
      }
      depth++;
    } else if (ch === '{') depth++;
    else if (ch === '}') depth = Math.max(0, depth - 1);
    i++;
  }
  return funcs;
}
