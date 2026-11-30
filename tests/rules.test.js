import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { lintC, lintBuildfile } from '../src/rules.js';

const ids = list => [...new Set(list.map(i => i.rule))].sort();

test('bad example triggers every C rule', () => {
  const src = fs.readFileSync(new URL('../examples/motor_bad.c', import.meta.url), 'utf8');
  assert.deepEqual(ids(lintC('motor_bad.c', src)), ['QNX001', 'QNX002', 'QNX003', 'QNX004', 'QNX005', 'QNX006', 'QNX007', 'QNX009']);
});

test('good example is clean', () => {
  const src = fs.readFileSync(new URL('../examples/motor_good.c', import.meta.url), 'utf8');
  assert.deepEqual(lintC('motor_good.c', src), []);
});

test('comments and strings never trigger rules', () => {
  const src = `// MsgReceive( here
void f(void){ const char *s = "MsgSend( x )"; /* malloc( 1 ) */ }`;
  assert.deepEqual(lintC('x.c', src), []);
});

test('server that replies is fine', () => {
  const src = `void srv(int chid){ for(;;){ int r = MsgReceive(chid,0,0,0); MsgReply(r,0,0,0);} }`;
  assert.deepEqual(lintC('x.c', src), []);
});

test('MsgError counts as a reply path', () => {
  const src = `void srv(int chid){ int r = MsgReceive(chid,0,0,0); MsgError(r, 5); }`;
  assert.equal(lintC('x.c', src).filter(i => i.rule === 'QNX001').length, 0);
});

test('ISR rule only fires on the registered handler', () => {
  const src = `void other(void){ printf("ok"); }
const struct sigevent *h(void *a,int id){ free(a); return 0; }
int main(void){ InterruptAttach(3, h, 0, 0, 0); return 0; }`;
  const r = lintC('x.c', src).filter(i => i.rule === 'QNX004');
  assert.equal(r.length, 1);
  assert.equal(r[0].function, 'h');
});

test('extern "C" wrapper does not hide functions', () => {
  const src = `extern "C" {\nvoid srv(int c){ MsgReceive(c,0,0,0); }\n}`;
  assert.equal(lintC('x.cpp', src).filter(i => i.rule === 'QNX001').length, 1);
});

test('checked ChannelCreate is not flagged', () => {
  const src = `void f(void){ int c = ChannelCreate(0); if (c == -1) return; }`;
  assert.equal(lintC('x.c', src).filter(i => i.rule === 'QNX006').length, 0);
});

test('resmgr without iofunc_attr_init', () => {
  const src = `int main(void){ resmgr_attach(d, 0, "/dev/x", 0, 0, 0, 0); }`;
  assert.deepEqual(ids(lintC('x.c', src)), ['QNX008']);
});

test('buildfile rules', () => {
  const bad = fs.readFileSync(new URL('../examples/bad.build', import.meta.url), 'utf8');
  assert.deepEqual(ids(lintBuildfile('bad.build', bad)), ['QNX010', 'QNX011']);
  const good = '[virtual=aarch64le,raw] .bootstrap = {\n startup-rpi4\n [+keeplinked] PATH=/proc/boot procnto-smp-instr\n}\n';
  assert.deepEqual(lintBuildfile('good.build', good), []);
});

test('pulse-only receiver is not a missing-reply bug', () => {
  const src = `typedef union { struct _pulse pulse; } msg_t;
int main(void){ msg_t m; for(;;){ int r = MsgReceive(chid, &m, sizeof m, NULL); } }`;
  assert.equal(lintC('x.c', src).filter(i => i.rule === 'QNX001').length, 0);
});

test('mmap_device_memory with MEM_PHYS ability is fine, mmap_device_io needs ThreadCtl', () => {
  const ok = `int main(void){ procmgr_ability(0, DENY_ALL | PROCMGR_AID_MEM_PHYS); mmap_device_memory(0, 4096, 0, 0, 0x1000); }`;
  assert.equal(lintC('x.c', ok).filter(i => i.rule === 'QNX005').length, 0);
  const bad = `int main(void){ mmap_device_io(8, 0x3f8); }`;
  assert.equal(lintC('x.c', bad).filter(i => i.rule === 'QNX005').length, 1);
});

test('printf in a loop is only flagged when the file sets a real-time policy', () => {
  const lab = `void f(int c){ for(;;){ MsgReceive(c,0,0,0); printf("x"); } }`;
  assert.equal(lintC('x.c', lab).filter(i => i.rule === 'QNX007').length, 0);
  const rt = `void g(void){ pthread_attr_setschedpolicy(&a, SCHED_FIFO); }\n` + lab;
  assert.equal(lintC('x.c', rt).filter(i => i.rule === 'QNX007').length, 1);
});
