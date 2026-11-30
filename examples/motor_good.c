/* Same motor controller after fixing every qnxlint finding. */
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
#include <sched.h>
#include <sys/neutrino.h>
#include <sys/mman.h>
#include <hw/inout.h>

static pthread_mutex_t g_lock;
static volatile int g_speed;

const struct sigevent *isr(void *area, int id)
{
    static struct sigevent ev;
    g_speed++;
    return &ev;
}

void *control_thread(void *arg)
{
    int chid = ChannelCreate(0);
    if (chid == -1) return NULL;
    struct _msg_info info;
    char msg[64];
    char copy[64];
    for (;;) {
        int rcvid = MsgReceive(chid, msg, sizeof msg, &info);
        if (rcvid > 0) {
            copy[0] = msg[0];
            MsgReply(rcvid, 0, copy, 1);
        }
    }
    return NULL;
}

int ask_sensor(int coid)
{
    char req[8] = "read";
    char rep[8];
    uint64_t timeout = 5000000;
    TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_REPLY, NULL, &timeout, NULL);
    return MsgSend(coid, req, sizeof req, rep, sizeof rep);
}

int main(void)
{
    pthread_mutexattr_t ma;
    pthread_mutexattr_init(&ma);
    pthread_mutexattr_setprotocol(&ma, PTHREAD_PRIO_INHERIT);
    pthread_mutex_init(&g_lock, &ma);

    ThreadCtl(_NTO_TCTL_IO_PRIV, 0);
    uintptr_t regs = mmap_device_io(0x20, 0x3F8);
    (void)regs;

    pthread_attr_t attr;
    struct sched_param sp = { .sched_priority = 40 };
    pthread_attr_init(&attr);
    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, SCHED_FIFO);
    pthread_attr_setschedparam(&attr, &sp);
    pthread_t t;
    pthread_create(&t, &attr, control_thread, NULL);
    pthread_join(t, NULL);
    return 0;
}
