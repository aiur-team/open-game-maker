#define _POSIX_C_SOURCE 200809L

#include "sink.h"

#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <sys/ioctl.h>
#include <sys/soundcard.h>
#include <unistd.h>

#define BLOCK_FRAMES 1024

typedef struct {
  ogm_audio_out_t base;
  int fd;
  pthread_t writer;
  bool started;
  atomic_bool stopping;
  ogm_audio_pull pull;
  void *user;
} oss_out_t;

static bool write_block(oss_out_t *out, const void *data, size_t length) {
  const char *bytes = data;
  while (length &&
         !atomic_load_explicit(&out->stopping, memory_order_relaxed)) {
    struct pollfd fd = {.fd = out->fd, .events = POLLOUT};
    int ready = poll(&fd, 1, 50);
    if (ready < 0 && errno == EINTR)
      continue;
    if (ready < 0 || (fd.revents & (POLLERR | POLLHUP | POLLNVAL)))
      return false;
    if (!ready)
      continue;

    ssize_t n = write(out->fd, bytes, length);
    if (n < 0 && (errno == EINTR || errno == EAGAIN || errno == EWOULDBLOCK))
      continue;
    if (n <= 0)
      return false;
    bytes += n;
    length -= (size_t)n;
  }
  return !length;
}

static void *writer(void *opaque) {
  oss_out_t *out = opaque;
  int16_t samples[2 * BLOCK_FRAMES];
  while (!atomic_load_explicit(&out->stopping, memory_order_relaxed)) {
    out->pull(out->user, samples, BLOCK_FRAMES);
    if (!write_block(out, samples, sizeof(samples)))
      break;
  }
  return NULL;
}

static bool start(ogm_audio_out_t *sink, ogm_audio_pull pull, void *user) {
  oss_out_t *out = (oss_out_t *)sink;
  if (out->started || !pull)
    return false;
  out->pull = pull;
  out->user = user;
  out->started = pthread_create(&out->writer, NULL, writer, out) == 0;
  return out->started;
}

static void close_sink(ogm_audio_out_t *sink) {
  oss_out_t *out = (oss_out_t *)sink;
  if (out->started) {
    atomic_store_explicit(&out->stopping, true, memory_order_relaxed);
    pthread_join(out->writer, NULL);
  }
  close(out->fd);
  free(out);
}

static int configure(int fd) {
  int fragments =
      (3 << 16) | 12; // Three 4 KB fragments if the driver supports it.
  ioctl(fd, SNDCTL_DSP_SETFRAGMENT, &fragments);
  int format = AFMT_S16_LE;
  int channels = 2;
  if (ioctl(fd, SNDCTL_DSP_SETFMT, &format) < 0 || format != AFMT_S16_LE ||
      ioctl(fd, SNDCTL_DSP_CHANNELS, &channels) < 0 || channels != 2)
    return 0;

  int rate = 44100;
  if (ioctl(fd, SNDCTL_DSP_SPEED, &rate) == 0 && rate == 44100)
    return rate;
  rate = 22050;
  return ioctl(fd, SNDCTL_DSP_SPEED, &rate) == 0 && rate > 0 ? rate : 0;
}

ogm_audio_out_t *ogm_audio_oss(const char *device, unsigned *sample_rate) {
  int fd = open(device, O_WRONLY | O_NONBLOCK | O_CLOEXEC);
  if (fd < 0)
    return NULL;
  int rate = configure(fd);
  oss_out_t *out = rate ? malloc(sizeof(*out)) : NULL;
  if (!out) {
    close(fd);
    return NULL;
  }

  *out = (oss_out_t){.base = {.start = start, .close = close_sink}, .fd = fd};
  atomic_init(&out->stopping, false);
  *sample_rate = (unsigned)rate;
  return &out->base;
}
