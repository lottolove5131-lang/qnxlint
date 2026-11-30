# Codelab: make a QNX Neutrino 8.0 message server hang-proof

Goal: take a small message-passing program for QNX Neutrino 8.0 and remove the four ways it can freeze a real-time system. You can run every step on any computer with Node.js 20+, and then build the fixed C code with `qcc` from QNX SDP 8.0 for QEMU or a board.

You need: this repository, Node.js 20 or newer. Optional: QNX SDP 8.0 (free for non-commercial use through QNX Everywhere) and a QEMU target.

## Step 1: run the checker on the broken program

```
node src/cli.js examples/motor_bad.c
```

You get nine findings. We fix the four that hang a system.

## Step 2: give every message a reply (QNX001)

On QNX a client that calls `MsgSend` stays blocked until the server calls `MsgReply` or `MsgError`. The broken `control_thread` receives and never answers.

```c
int rcvid = MsgReceive(chid, msg, sizeof msg, &info);
if (rcvid > 0) {
    MsgReply(rcvid, 0, copy, 1);   /* or MsgError(rcvid, EINVAL) */
}
```

Remember `rcvid == 0` is a pulse and needs no reply, and `rcvid == -1` is an error.

## Step 3: bound every wait (QNX002)

A client must not trust the server to be alive. Arm a reply timeout before `MsgSend`:

```c
uint64_t timeout = 5000000;   /* 5 ms in nanoseconds */
TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_REPLY, NULL, &timeout, NULL);
int rc = MsgSend(coid, req, sizeof req, rep, sizeof rep);
if (rc == -1 && errno == ETIMEDOUT) { /* degrade gracefully */ }
```

## Step 4: stop priority inversion (QNX003)

```c
pthread_mutexattr_t ma;
pthread_mutexattr_init(&ma);
pthread_mutexattr_setprotocol(&ma, PTHREAD_PRIO_INHERIT);
pthread_mutex_init(&lock, &ma);
```

With inheritance the thread holding the mutex runs at the priority of the highest waiter, so a medium-priority thread cannot starve it.

## Step 5: keep interrupt handlers tiny (QNX004)

A function passed to `InterruptAttach` runs in interrupt context. Do not print, allocate or lock. Return a `struct sigevent` that wakes a thread, or use `InterruptAttachEvent` and do the work in the thread:

```c
const struct sigevent *isr(void *area, int id) {
    static struct sigevent ev;
    return &ev;
}
```

## Step 6: verify

```
node src/cli.js examples/motor_good.c    # no findings
npm test
```

Build the fixed program for QNX 8.0 with the SDK toolchain, for example `qcc -Vgcc_ntoaarch64le -o motor motor_good.c`, and run it on the QEMU image or board.
