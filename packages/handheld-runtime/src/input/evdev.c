#define _POSIX_C_SOURCE 200809L

#include "input.h"

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

enum { BITS_PER_WORD = CHAR_BIT * sizeof(unsigned long) };

void ogm_evdev_open(ogm_input_t *input, const char *path) {
  input->fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
  if (input->fd < 0)
    fprintf(stderr, "evdev: %s: %s\n", path, strerror(errno));
  else
    input->device = path;
}

static void reconcile_keys(ogm_input_t *input) {
  unsigned long keys[(KEY_CNT + BITS_PER_WORD - 1) / BITS_PER_WORD] = {0};
  bool have_state =
      input->fd >= 0 && ioctl(input->fd, EVIOCGKEY(sizeof(keys)), keys) >= 0;
  for (uint16_t code = 0; code < KEY_CNT; code++) {
    bool down = have_state &&
                (keys[code / BITS_PER_WORD] & (1UL << (code % BITS_PER_WORD)));
    if (input->evdev_down[code] != down) {
      ogm_input_push(input, code, down);
      input->evdev_down[code] = down;
    }
  }
}

static void evdev_event(ogm_input_t *input, const struct input_event *event) {
  if (event->type == EV_SYN && event->code == SYN_DROPPED) {
    input->evdev_desynced = true;
    return;
  }
  if (input->evdev_desynced) {
    // Events through the next SYN_REPORT cannot reconstruct key state.
    if (event->type == EV_SYN && event->code == SYN_REPORT) {
      reconcile_keys(input);
      input->evdev_desynced = false;
    }
    return;
  }
  if (event->type == EV_KEY && event->code < KEY_CNT &&
      (event->value == 0 || event->value == 1)) {
    ogm_input_push(input, event->code, event->value);
    input->evdev_down[event->code] = event->value;
  }
}

void ogm_evdev_poll(ogm_input_t *input) {
  if (input->fd < 0)
    return;

  for (size_t i = 0; i < 4 * OGM_INPUT_QUEUE; i++) {
    char *event = (char *)&input->partial;
    ssize_t n = read(input->fd, event + input->partial_bytes,
                     sizeof(input->partial) - input->partial_bytes);
    if (n < 0 && errno == EINTR)
      continue;
    if (n < 0 && (errno == EAGAIN || errno == EWOULDBLOCK))
      break;
    if (n <= 0) {
      if (n < 0)
        fprintf(stderr, "evdev: %s: %s\n", input->device, strerror(errno));
      close(input->fd);
      input->fd = -1;
      input->device = NULL;
      reconcile_keys(input);
      break;
    }
    input->partial_bytes += (size_t)n;
    if (input->partial_bytes == sizeof(input->partial)) {
      evdev_event(input, &input->partial);
      input->partial_bytes = 0;
    }
  }
}
