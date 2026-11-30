#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { lintC, lintBuildfile, RULES } from './rules.js';

const C_EXT = new Set(['.c', '.h', '.cc', '.cpp', '.cxx', '.hpp']);
const SKIP = new Set(['node_modules', '.git', 'build', 'out']);

export function collect(target) {
  const st = fs.statSync(target);
  if (st.isFile()) return [target];
  const files = [];
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(target, e.name);
    if (e.isDirectory()) files.push(...collect(p));
    else if (C_EXT.has(path.extname(e.name).toLowerCase()) || /\.build$/.test(e.name)) files.push(p);
  }
  return files;
}

export function lintPaths(targets) {
  const issues = [];
  let count = 0;
  for (const t of targets) for (const f of collect(t)) {
    const src = fs.readFileSync(f, 'utf8');
    count++;
    const rel = path.relative(process.cwd(), f).replace(/\\/g, '/');
    issues.push(...(f.endsWith('.build') ? lintBuildfile(rel, src) : lintC(rel, src)));
  }
  return { files: count, issues };
}

export function toSarif(issues) {
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'qnxlint', informationUri: 'https://github.com/lottolove5131-lang/qnxlint', rules: Object.entries(RULES).map(([id, r]) => ({ id, name: r.title, shortDescription: { text: r.title }, fullDescription: { text: r.why } })) } },
      results: issues.map(i => ({
        ruleId: i.rule,
        level: i.severity === 'info' ? 'note' : i.severity,
        message: { text: i.detail || i.title },
        locations: [{ physicalLocation: { artifactLocation: { uri: i.file }, region: { startLine: i.line } } }],
      })),
    }],
  };
}

function main(argv) {
  const args = argv.slice(2);
  let format = 'text';
  const targets = [];
  let failOn = 'error';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--format') format = args[++i];
    else if (args[i] === '--fail-on') failOn = args[++i];
    else if (args[i] === '--rules') { for (const [id, r] of Object.entries(RULES)) console.log(`${id}  ${r.sev.padEnd(7)} ${r.title}`); return 0; }
    else if (args[i] === '-h' || args[i] === '--help') { console.log('usage: qnxlint [--format text|json|sarif] [--fail-on error|warning|info|never] <file|dir>...\n       qnxlint --rules'); return 0; }
    else targets.push(args[i]);
  }
  if (!targets.length) { console.error('qnxlint: no input. try: qnxlint examples/'); return 2; }
  const { files, issues } = lintPaths(targets);
  issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  if (format === 'json') console.log(JSON.stringify({ files, issues }, null, 2));
  else if (format === 'sarif') console.log(JSON.stringify(toSarif(issues), null, 2));
  else {
    for (const i of issues) {
      console.log(`${i.file}:${i.line}: ${i.severity}: [${i.rule}] ${i.title}`);
      console.log(`    ${i.detail}`);
      console.log(`    why: ${i.why}`);
    }
    const c = s => issues.filter(i => i.severity === s).length;
    console.log(`\nqnxlint: ${files} file(s), ${c('error')} error(s), ${c('warning')} warning(s), ${c('info')} note(s)`);
  }
  const rank = { info: 1, warning: 2, error: 3 };
  if (failOn === 'never') return 0;
  return issues.some(i => rank[i.severity] >= rank[failOn]) ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('cli.js') || process.argv[1]?.endsWith('qnxlint')) {
  process.exitCode = main(process.argv);
}
