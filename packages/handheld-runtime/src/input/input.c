#include "input.h"

#include <unistd.h>

int ogm_input_open(ogm_input_t *input, const char *device, const char *replay) {
  *input = (ogm_input_t){.fd = -1};
  if (replay) {
    input->replay_path = replay;
    input->replay = fopen(replay, "r");
    if (!input->replay) {
      perror(replay);
      return -1;
    }
    return ogm_input_replay_next(input);
  }
  if (device)
    ogm_evdev_open(input, device);
  return 0;
}

void ogm_input_push(ogm_input_t *input, uint16_t code, int value) {
  size_t tail = (input->head + input->count) % OGM_INPUT_QUEUE;
  input->pairs[tail][0] = code;
  input->pairs[tail][1] = value;
  if (input->count < OGM_INPUT_QUEUE)
    input->count++;
  else
    input->head = (input->head + 1) % OGM_INPUT_QUEUE;
}

int ogm_input_tick(ogm_input_t *input, uint32_t tick) {
  if (!input->replay) {
    ogm_evdev_poll(input);
    return 0;
  }
  ogm_input_clear(input);
  while (input->pending && input->next_tick == tick) {
    if (input->count == OGM_INPUT_QUEUE) {
      fprintf(stderr, "input replay: more than %d events at one tick\n",
              OGM_INPUT_QUEUE);
      return -1;
    }
    ogm_input_push(input, input->next_code, input->next_value);
    if (ogm_input_replay_next(input) < 0)
      return -1;
  }
  return 0;
}

size_t ogm_input_peek(const ogm_input_t *input, int32_t *out) {
  if (!input)
    return 0;
  for (size_t i = 0; i < input->count; i++) {
    size_t index = (input->head + i) % OGM_INPUT_QUEUE;
    out[2 * i] = input->pairs[index][0];
    out[2 * i + 1] = input->pairs[index][1];
  }
  return input->count;
}

void ogm_input_clear(ogm_input_t *input) {
  if (input)
    input->head = input->count = 0;
}

void ogm_input_close(ogm_input_t *input) {
  if (input->fd >= 0)
    close(input->fd);
  if (input->replay)
    fclose(input->replay);
}
