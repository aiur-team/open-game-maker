#ifndef OGM_DEVICE_INPUT_H
#define OGM_DEVICE_INPUT_H

#include <linux/input.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#define OGM_INPUT_QUEUE 256

typedef struct ogm_input {
  int fd;
  const char *device;
  struct input_event partial;
  size_t partial_bytes;
  bool evdev_down[KEY_CNT];
  bool evdev_desynced;
  FILE *replay;
  const char *replay_path;
  uint32_t next_tick;
  uint16_t next_code;
  int next_value;
  unsigned line;
  bool pending;
  size_t head;
  size_t count;
  int32_t pairs[OGM_INPUT_QUEUE][2];
} ogm_input_t;

int ogm_input_open(ogm_input_t *input, const char *device, const char *replay);
int ogm_input_tick(ogm_input_t *input, uint32_t tick);
size_t ogm_input_peek(const ogm_input_t *input, int32_t *out);
void ogm_input_clear(ogm_input_t *input);
void ogm_input_close(ogm_input_t *input);

void ogm_evdev_open(ogm_input_t *input, const char *path);
void ogm_evdev_poll(ogm_input_t *input);
int ogm_input_replay_next(ogm_input_t *input);
void ogm_input_push(ogm_input_t *input, uint16_t code, int value);

#endif
