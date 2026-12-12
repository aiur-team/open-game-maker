#define _POSIX_C_SOURCE 200809L

#include "input.h"

#include <ctype.h>
#include <errno.h>
#include <stdlib.h>
#include <string.h>

static bool field(char **cursor, unsigned long max, unsigned long *out) {
  char *start = *cursor;
  while (isspace((unsigned char)*start))
    start++;
  if (*start < '0' || *start > '9')
    return false;

  errno = 0;
  char *end;
  unsigned long value = strtoul(start, &end, 10);
  if (errno == ERANGE || value > max || (*end && !isspace((unsigned char)*end)))
    return false;
  *cursor = end;
  *out = value;
  return true;
}

int ogm_input_replay_next(ogm_input_t *input) {
  char line[128];
  input->pending = false;
  while (fgets(line, sizeof(line), input->replay)) {
    char *cursor = line;
    unsigned long tick, code, value;
    input->line++;
    while (isspace((unsigned char)*cursor))
      cursor++;
    if (!*cursor && (strchr(line, '\n') || feof(input->replay)))
      continue;
    if ((!strchr(line, '\n') && !feof(input->replay)) ||
        !field(&cursor, UINT32_MAX, &tick) ||
        !field(&cursor, UINT16_MAX, &code) || !field(&cursor, 1, &value))
      goto invalid;
    while (isspace((unsigned char)*cursor))
      cursor++;
    if (*cursor || tick < input->next_tick)
      goto invalid;
    input->next_tick = (uint32_t)tick;
    input->next_code = (uint16_t)code;
    input->next_value = (int)value;
    input->pending = true;
    return 0;
  }
  if (!ferror(input->replay))
    return 0;
  perror(input->replay_path);
  return -1;

invalid:
  fprintf(stderr, "input replay: invalid event at %s:%u\n", input->replay_path,
          input->line);
  return -1;
}
