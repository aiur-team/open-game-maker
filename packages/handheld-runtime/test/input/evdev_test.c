#define _POSIX_C_SOURCE 200809L

#include "input.h"
#include <errno.h>
#include <limits.h>
#include <stdarg.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

enum { BITS_PER_WORD = CHAR_BIT * sizeof(unsigned long) };
static unsigned long device_keys[(KEY_CNT + BITS_PER_WORD - 1) / BITS_PER_WORD];
static int device_fd = -1;
static bool key_query_available = true;

// The test reads events from a pipe and supplies the evdev key bitmap on query.
int ioctl(int fd, unsigned long request, ...) {
  if (fd != device_fd || request != EVIOCGKEY(sizeof(device_keys)) ||
      !key_query_available) {
    errno = ENOTTY;
    return -1;
  }
  va_list args;
  va_start(args, request);
  unsigned long *keys = va_arg(args, unsigned long *);
  va_end(args);
  memcpy(keys, device_keys, sizeof(device_keys));
  return sizeof(device_keys);
}

static void check(bool ok, const char *message) {
  if (!ok) {
    fprintf(stderr, "%s\n", message);
    exit(1);
  }
}

static void expect_events(ogm_input_t *input, const int32_t *expected,
                          size_t count, const char *message) {
  int32_t pairs[2 * OGM_INPUT_QUEUE];
  check(ogm_input_peek(input, pairs) == count &&
            (!count || !memcmp(pairs, expected, 2 * count * sizeof(*pairs))),
        message);
  ogm_input_clear(input);
}

int main(void) {
  int fd[2];
  check(pipe(fd) == 0, "open pipe");
  char path[64];
  snprintf(path, sizeof(path), "/proc/self/fd/%d", fd[0]);
  ogm_input_t input;
  check(ogm_input_open(&input, path, NULL) == 0 && input.fd >= 0, "open input");
  device_fd = input.fd;
  const struct input_event events[] = {
      {.type = EV_KEY, .code = 57, .value = 1},
      {.type = EV_SYN, .code = SYN_REPORT},
      {.type = EV_KEY, .code = 57, .value = 2},
      {.type = EV_KEY, .code = 57, .value = 0},
  };
  check(write(fd[1], events, sizeof(events)) == sizeof(events), "write events");
  check(ogm_input_tick(&input, 0) == 0, "poll events");
  const int32_t expected[] = {57, 1, 57, 0};
  expect_events(&input, expected, 2, "expected press and release only");
  expect_events(&input, NULL, 0, "queue drained");

  const struct input_event pressed[] = {
      {.type = EV_KEY, .code = 57, .value = 1},
      {.type = EV_KEY, .code = 28, .value = 1},
  };
  check(write(fd[1], pressed, sizeof(pressed)) == sizeof(pressed), "press keys");
  check(ogm_input_tick(&input, 1) == 0, "poll pressed keys");
  const int32_t held[] = {57, 1, 28, 1};
  expect_events(&input, held, 2, "keys were held before the drop");

  const struct input_event dropped[] = {
      {.type = EV_SYN, .code = SYN_DROPPED},
      {.type = EV_KEY, .code = 28, .value = 0},
  };
  check(write(fd[1], dropped, sizeof(dropped)) == sizeof(dropped), "drop event");
  check(ogm_input_tick(&input, 2) == 0, "poll incomplete dropped packet");
  expect_events(&input, NULL, 0, "ignore key changes until synchronization");

  device_keys[28 / BITS_PER_WORD] |= 1UL << (28 % BITS_PER_WORD);
  device_keys[29 / BITS_PER_WORD] |= 1UL << (29 % BITS_PER_WORD);
  const struct input_event report = {.type = EV_SYN, .code = SYN_REPORT};
  check(write(fd[1], &report, sizeof(report)) == sizeof(report), "report state");
  check(ogm_input_tick(&input, 3) == 0, "poll synchronization");
  const int32_t reconciled[] = {29, 1, 57, 0};
  expect_events(&input, reconciled, 2, "report only current key state changes");

  key_query_available = false;
  const struct input_event missing_state[] = {
      {.type = EV_SYN, .code = SYN_DROPPED},
      {.type = EV_SYN, .code = SYN_REPORT},
  };
  check(write(fd[1], missing_state, sizeof(missing_state)) == sizeof(missing_state),
        "drop event without query support");
  check(ogm_input_tick(&input, 4) == 0, "poll with missing state");
  const int32_t released[] = {28, 0, 29, 0};
  expect_events(&input, released, 2, "clear held keys when state is unavailable");

  check(write(fd[1], pressed, sizeof(pressed)) == sizeof(pressed), "press again");
  check(ogm_input_tick(&input, 5) == 0, "poll keys after recovery");
  expect_events(&input, held, 2, "resume key events after recovery");
  close(fd[1]);
  check(ogm_input_tick(&input, 6) == 0, "poll disconnected device");
  const int32_t disconnected[] = {28, 0, 57, 0};
  expect_events(&input, disconnected, 2, "clear held keys on disconnect");
  ogm_input_close(&input);
  close(fd[0]);
  return 0;
}
