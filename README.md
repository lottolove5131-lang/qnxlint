# qnxlint

A static checker for real-time hazards in **QNX Neutrino 8.0 (QNX SDP 8.0 / QNX Everywhere)** C/C++ code and IFS buildfiles.

QNX is a microkernel RTOS: clients block in `MsgSend`, servers must `MsgReply`, device registers need I/O privilege, ISRs may not block. These rules are easy to break and the failures show up late, on the target, as a frozen system. `qnxlint` finds them on the host in milliseconds, with no SDK needed, and explains why each one matters.

Category: **Developer Tooling & Host Tools** (QNX Global Hackathon 2026).

## What it checks

| Rule | Severity | Finds |
|---|---|---|
| QNX001 | error | A function that calls `MsgReceive*` and never `MsgReply`/`MsgError` (clients stay REPLY-blocked). Pulse-only receivers are recognised and skipped. |
| QNX002 | warning | `MsgSend*` with no `TimerTimeout()` armed first (a dead server freezes the caller). |
| QNX003 | warning | Mutexes created without `PTHREAD_PRIO_INHERIT` (priority inversion). |
| QNX004 | error | Blocking, allocating or I/O calls inside a function registered with `InterruptAttach()`. |
| QNX005 | warning | `mmap_device_io()` without `ThreadCtl(_NTO_TCTL_IO_PRIV)`; `mmap_device_memory()` without that or the `PROCMGR_AID_MEM_PHYS` ability. |
| QNX006 | warning | Unchecked result of `ChannelCreate`, `ConnectAttach`, `name_attach`, `name_open`, `resmgr_attach`, `dispatch_create`. |
| QNX007 | warning | `malloc`/`free` (and `printf` when the file uses SCHED_FIFO/RR) inside the main wait loop. |
| QNX008 | error | `resmgr_attach()` without `iofunc_attr_init()`. |
| QNX009 | info | `pthread_create()` with no scheduling policy or priority anywhere in the file. |
| QNX010 / QNX011 | error / warning | IFS buildfile with no `procnto` / no `startup-*` line. |

Comments and string literals are stripped before matching, `extern "C"` blocks are handled, and each finding says why it matters (`--format text`), or is emitted as JSON or SARIF 2.1.0 for CI and code-scanning UIs.

## Run it

Target software: QNX Neutrino **8.0** (QNX SDP 8.0), any target including QEMU. The checker itself is a host tool: Node.js 20 or newer on Windows, macOS or Linux, **no dependencies**, no QNX installation required.

```
node src/cli.js examples/                         # human readable
node src/cli.js --format sarif src/ > qnx.sarif   # CI / GitHub code scanning
node src/cli.js --fail-on warning .               # exit code 1 for CI gates
node src/cli.js --rules                           # list rules
npm test                                          # 13 tests
```

`examples/motor_bad.c` is a motor-controller sketch with eight deliberate real-time bugs; `examples/motor_good.c` is the same program after fixing every finding and is reported clean (a test pins both). `examples/bad.build` shows the buildfile rules.

## How it was checked against real QNX code

Besides the unit tests, the checker was run over three public repositories of QNX 8.0 sample code (a QNX training lab collection, a set of QNX RTOS examples and a QNX pulse/IoT project, 150 files in total). That run found two false positives in the first version (pulse-only receivers flagged by QNX001, and `mmap_device_memory` guarded by the `PROCMGR_AID_MEM_PHYS` ability flagged by QNX005). Both were fixed and are now regression tests. The remaining findings on teaching samples are real, for example `MsgSend` clients without `TimerTimeout` and mutexes without priority inheritance.

## Honest limits

* It is a pattern-based checker, not a compiler. It does not do data-flow analysis, so a reply sent from another function will still be reported by QNX001, and rules are scoped to a function or file.
* It has not been run on a QNX target. It analyses source that targets QNX 8.0; it does not build or boot it.
* Rules come from the QNX Neutrino documentation and public QNX sample code, not from any private QNX material.

## Tutorial

`docs/codelab.md` walks through fixing a QNX 8.0 server step by step (reply paths, `TimerTimeout`, priority inheritance, interrupt handlers) using this tool.

## License

MIT
