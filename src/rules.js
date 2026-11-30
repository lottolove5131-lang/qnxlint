import { stripNoise, findFunctions, lineOf } from './scan.js';

const has = (text, re) => re.test(text);
const calls = (text, names) => new RegExp('\\b(?:' + names.join('|') + ')\\s*\\(').test(text);

const ISR_UNSAFE = [
  'printf', 'fprintf', 'sprintf', 'snprintf', 'puts', 'malloc', 'calloc', 'realloc', 'free', 'new',
  'pthread_mutex_lock', 'pthread_mutex_trylock', 'pthread_cond_wait', 'pthread_cond_signal',
  'sleep', 'usleep', 'delay', 'nanosleep', 'MsgSend', 'MsgSendv', 'MsgSendnc', 'MsgReceive', 'ConnectAttach',
  'fopen', 'fclose', 'fread', 'fwrite', 'open', 'read', 'write', 'close', 'sem_wait', 'std::cout',
];

export const RULES = {
  'QNX001': { sev: 'error', title: 'MsgReceive without any reply path',
    why: 'A client blocked in MsgSend stays REPLY-blocked until the server calls MsgReply or MsgError. A receive loop with no reply leaks blocked clients and can wedge the whole system.' },
  'QNX002': { sev: 'warning', title: 'MsgSend without a timeout',
    why: 'MsgSend blocks until the server replies. Without TimerTimeout armed first, a hung or dead server freezes the caller forever, which is not acceptable for a hard deadline.' },
  'QNX003': { sev: 'warning', title: 'Mutex without priority inheritance',
    why: 'On a priority-scheduled system a low-priority thread holding a plain mutex can block a high-priority thread indefinitely (priority inversion). Use pthread_mutexattr_setprotocol(PTHREAD_PRIO_INHERIT).' },
  'QNX004': { sev: 'error', title: 'Unsafe call inside an interrupt handler',
    why: 'InterruptAttach() handlers run in interrupt context. They must not block, allocate, take mutexes or do I/O. Return a struct sigevent and do the work in a thread (or use InterruptAttachEvent).' },
  'QNX005': { sev: 'warning', title: 'Device mapping without I/O privilege or MEM_PHYS ability',
    why: 'mmap_device_io() needs ThreadCtl(_NTO_TCTL_IO_PRIV, 0); mmap_device_memory() needs the PROCMGR_AID_MEM_PHYS ability (or root). Without them the call fails with EPERM at runtime.' },
  'QNX006': { sev: 'warning', title: 'Return value of ChannelCreate/ConnectAttach/name_attach not checked',
    why: 'These calls return -1 (or NULL for name_attach) on failure. Using the result as a valid id corrupts every later message.' },
  'QNX007': { sev: 'warning', title: 'Allocation or console I/O inside a real-time loop',
    why: 'malloc/free/printf can block on locks and have unbounded execution time. Pre-allocate before the loop and log from a low-priority thread.' },
  'QNX008': { sev: 'error', title: 'resmgr_attach without iofunc_attr_init',
    why: 'A resource manager needs an initialized iofunc_attr_t for each path it registers; an uninitialized attribute gives undefined permissions and OCB behaviour.' },
  'QNX009': { sev: 'info', title: 'Real-time thread created without setting policy/priority',
    why: 'Threads default to priority inherited from the creator. Real-time work should set SCHED_FIFO/SCHED_RR and an explicit priority with pthread_attr_setschedpolicy and PTHREAD_EXPLICIT_SCHED.' },
  'QNX010': { sev: 'error', title: 'Buildfile has no procnto',
    why: 'An IFS buildfile must launch the microkernel: a line starting with [ ... ] procnto-smp-instr (or procnto) is required.' },
  'QNX011': { sev: 'warning', title: 'Buildfile has no startup line',
    why: 'Without a startup-* line the image has no board startup code and will not boot on hardware.' },
};

function issue(rule, file, line, detail, fn) {
  const r = RULES[rule];
  return { rule, severity: r.sev, title: r.title, file, line, function: fn || null, detail: detail || '', why: r.why };
}

export function lintC(file, source) {
  const out = [];
  let clean = stripNoise(source);
  clean = clean.replace(/extern\s*"\s*"\s*\{/g, m => ' '.repeat(m.length));
  const funcs = findFunctions(clean);
  const body = f => clean.slice(f.bodyStart, f.end);
  const ln = idx => lineOf(clean, idx);

  // file-level facts
  const fileHasInherit = /PTHREAD_PRIO_INHERIT|pthread_mutexattr_setprotocol/.test(clean);
  const fileHasIoPriv = /ThreadCtl\s*\(\s*_NTO_TCTL_IO(_PRIV)?\b/.test(clean);
  const fileHasAttrInit = /\biofunc_attr_init\s*\(/.test(clean);
  const fileHasPolicy = /pthread_attr_setschedpolicy|pthread_setschedparam|pthread_attr_setschedparam|SchedSet\s*\(|sched_setscheduler/.test(clean);

  // QNX008
  { const m = clean.match(/\bresmgr_attach\s*\(/);
    if (m && !fileHasAttrInit) out.push(issue('QNX008', file, ln(m.index), 'resmgr_attach() is called but iofunc_attr_init() never appears in this file.')); }

  // QNX003
  { const m = clean.match(/\bpthread_mutex_init\s*\(|PTHREAD_MUTEX_INITIALIZER/);
    if (m && !fileHasInherit) out.push(issue('QNX003', file, ln(m.index), 'A mutex is created but PTHREAD_PRIO_INHERIT is never requested in this file.')); }

  // QNX005
  { const m = clean.match(/\bmmap_device_(io|memory)\s*\(/);
    if (m) {
      const okMem = fileHasIoPriv || /procmgr_ability\s*\(|PROCMGR_AID_MEM_PHYS/.test(clean);
      if (m[1] === 'io' ? !fileHasIoPriv : !okMem)
        out.push(issue('QNX005', file, ln(m.index), m[0].replace(/\s*\($/, '') + '() is used but the file neither calls ThreadCtl(_NTO_TCTL_IO_PRIV, 0)' + (m[1] === 'memory' ? ' nor procmgr_ability() with PROCMGR_AID_MEM_PHYS.' : '.')));
    } }

  // QNX009
  { const m = clean.match(/\bpthread_create\s*\(/);
    if (m && !fileHasPolicy) out.push(issue('QNX009', file, ln(m.index), 'pthread_create() is used and no scheduling policy or priority is set anywhere in this file.')); }

  // QNX004: find handler names passed to InterruptAttach
  const handlers = new Set();
  for (const m of clean.matchAll(/\bInterruptAttach\s*\(([^;]*?)\)\s*;/gs)) {
    const args = m[1].split(',').map(s => s.trim());
    if (args[1]) handlers.add(args[1].replace(/^&/, ''));
  }

  for (const f of funcs) {
    const b = body(f);
    const fl = f.line;

    if (calls(b, ['MsgReceive', 'MsgReceivev', 'MsgReceivePulse', 'MsgReceivePulsev', 'dispatch_block'])
        && !calls(b, ['MsgReply', 'MsgReplyv', 'MsgError', 'MsgReplyv', 'resmgr_msgreply', 'dispatch_handler', 'MsgDeliverEvent'])
        && /\bMsgReceive/.test(b)
        && !/\b_pulse\b/.test(clean)) {
      out.push(issue('QNX001', file, fl, `${f.name}() receives messages but never calls MsgReply/MsgError.`, f.name));
    }

    { const m = b.match(/\bMsgSend(?:v|nc|vnc|svnc|v_r|_r)?\s*\(/);
      if (m && !calls(b, ['TimerTimeout'])) out.push(issue('QNX002', file, fl + (b.slice(0, m.index).match(/\n/g) || []).length, `${f.name}() calls ${m[0].replace(/\s*\($/, '')}() with no TimerTimeout() armed first.`, f.name)); }

    if (handlers.has(f.name)) {
      for (const bad of ISR_UNSAFE) {
        const re = bad === 'std::cout' ? /std::cout/ : new RegExp('\\b' + bad + '\\s*\\(');
        const m = b.match(re);
        if (m) out.push(issue('QNX004', file, fl + (b.slice(0, m.index).match(/\n/g) || []).length, `${f.name}() is an InterruptAttach handler and calls ${bad}.`, f.name));
      }
    }

    // QNX006: x = ChannelCreate(...); with no check on x
    for (const m of b.matchAll(/\b([A-Za-z_]\w*)\s*=\s*(ChannelCreate|ConnectAttach|name_attach|name_open|resmgr_attach|dispatch_create|dispatch_create_channel|ChannelCreate_r|ConnectAttach_r)\s*\(/g)) {
      const v = m[1];
      const checked = new RegExp(`\\b${v}\\s*(==|!=|<|<=|>|>=)\\s*(-1|NULL|0|nullptr)|\\(\\s*!\\s*${v}\\s*\\)|if\\s*\\(\\s*${v}\\s*\\)|!\\s*${v}\\b|-1\\s*(==|!=)\\s*${v}|NULL\\s*(==|!=)\\s*${v}`).test(b);
      if (!checked) out.push(issue('QNX006', file, fl + (b.slice(0, m.index).match(/\n/g) || []).length, `${m[2]}() result stored in '${v}' is never compared with -1/NULL in ${f.name}().`, f.name));
    }

    // QNX007: loop containing a blocking wait + malloc/printf
    for (const m of b.matchAll(/\b(while\s*\(\s*(1|true)\s*\)|for\s*\(\s*;\s*;\s*\))\s*\{/g)) {
      let d = 1; let x = m.index + m[0].length;
      while (x < b.length && d > 0) { if (b[x] === '{') d++; else if (b[x] === '}') d--; x++; }
      const loop = b.slice(m.index, x);
      const waits = calls(loop, ['MsgReceive', 'MsgReceivev', 'MsgReceivePulse', 'sigwaitinfo', 'sem_wait', 'InterruptWait', 'clock_nanosleep', 'nanosleep', 'dispatch_block', 'pthread_cond_wait', 'TimerTimeout']);
      if (!waits) continue;
      const rtFile = /SCHED_FIFO|SCHED_RR|SchedSet|pthread_setschedprio/.test(clean);
      const bad = ['malloc', 'calloc', 'realloc', 'free', ...(rtFile ? ['printf', 'fprintf', 'puts'] : [])].find(n => new RegExp('\\b' + n + '\\s*\\(').test(loop));
      if (bad) {
        const off = (b.slice(0, m.index + loop.search(new RegExp('\\b' + bad + '\\s*\\('))).match(/\n/g) || []).length;
        out.push(issue('QNX007', file, fl + off, `${bad}() is called inside the main wait loop of ${f.name}().`, f.name));
      }
    }
  }
  return out;
}

export function lintBuildfile(file, source) {
  const out = [];
  const lines = source.split(/\r?\n/).filter(l => !/^\s*#/.test(l));
  const text = lines.join('\n');
  if (!/\bprocnto(-smp)?(-instr)?\b/.test(text)) out.push(issue('QNX010', file, 1, 'No procnto line found.'));
  if (!/^\s*startup-/m.test(text)) out.push(issue('QNX011', file, 1, 'No startup-* line found.'));
  return out;
}
