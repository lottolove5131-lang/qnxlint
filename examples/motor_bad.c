/* Motor controller sketch for QNX Neutrino 8.0 - contains deliberate real-time bugs. */
#include <stdio.h>
#include <stdlib.h>
#include <pthread.h>
#include <sys/neutrino.h>
#include <sys/mman.h>
#include <hw/inout.h>

static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static int g_speed;

const struct sigevent *isr(void *area, int id)
{
    printf("tick\n");
    pthread_mutex_lock(&g_lock);
    g_speed++;
    pthread_mutex_unlock(&g_lock);
    return NULL;
}

void *control_thread(void *arg)
{
    int chid = ChannelCreate(0);
    struct _msg_info info;
    char msg[64];
    for (;;) {
        int rcvid = MsgReceive(chid, msg, sizeof msg, &info);
        char *copy = malloc(64);
        printf("got %d\n", rcvid);
        free(copy);
    }
    return NULL;
}

int ask_sensor(int coid)
{
    char req[8] = "read";
    char rep[8];
    return MsgSend(coid, req, sizeof req, rep, sizeof rep);
}

int main(void)
{
    uintptr_t regs = mmap_device_io(0x20, 0x3F8);
    pthread_t t;
    pthread_create(&t, NULL, control_thread, NULL);
    InterruptAttach(7, isr, NULL, 0, 0);
    pthread_join(t, NULL);
    return 0;
}
