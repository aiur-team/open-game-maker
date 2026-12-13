#include "replay.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint32_t read_u32(const unsigned char *bytes) {
  return (uint32_t)bytes[0] | (uint32_t)bytes[1] << 8 |
         (uint32_t)bytes[2] << 16 | (uint32_t)bytes[3] << 24;
}

static int load_records(ogm_replay_t *replay, FILE *file) {
  unsigned char bytes[8];
  size_t read = fread(bytes, 1, sizeof(bytes), file);
  if (read < 4 || memcmp(bytes, "OGMR", 4)) {
    fprintf(stderr, "ogmrt: replay: bad magic\n");
    return 1;
  }
  if (read != sizeof(bytes)) {
    fprintf(stderr, "ogmrt: replay: truncated header\n");
    return 1;
  }
  if (bytes[4] != 1 || bytes[5] != 0) {
    fprintf(stderr, "ogmrt: replay: unsupported version %u\n",
            bytes[4] | (unsigned)bytes[5] << 8);
    return 1;
  }
  if (bytes[6] != 0 || bytes[7] != 0) {
    fprintf(stderr, "ogmrt: replay: unsupported header flags\n");
    return 1;
  }

  size_t capacity = 0;
  while ((read = fread(bytes, 1, sizeof(bytes), file)) != 0) {
    if (read != sizeof(bytes)) {
      fprintf(stderr, "ogmrt: replay: record %zu truncated\n", replay->count);
      return 1;
    }
    uint32_t tick = read_u32(bytes);
    if (replay->count && tick <= replay->records[replay->count - 1].tick) {
      fprintf(stderr,
              "ogmrt: replay: record %zu tick %" PRIu32 " not after %" PRIu32
              "\n",
              replay->count, tick, replay->records[replay->count - 1].tick);
      return 1;
    }
    if (replay->count == capacity) {
      if (capacity > SIZE_MAX / 2 / sizeof(*replay->records)) {
        fprintf(stderr, "ogmrt: replay: too many records\n");
        return 1;
      }
      capacity = capacity ? capacity * 2 : 64;
      ogm_replay_record_t *records =
          realloc(replay->records, capacity * sizeof(*records));
      if (!records) {
        fprintf(stderr, "ogmrt: replay: could not allocate records\n");
        return 1;
      }
      replay->records = records;
    }
    replay->records[replay->count++] =
        (ogm_replay_record_t){tick, read_u32(bytes + 4)};
  }
  if (ferror(file)) {
    perror("ogmrt: replay");
    return 1;
  }
  return 0;
}

int ogm_replay_load(ogm_replay_t *replay, const char *path) {
  FILE *file = fopen(path, "rb");
  if (!file) {
    perror(path);
    return 1;
  }
  ogm_replay_t loaded = {0};
  int status = load_records(&loaded, file);
  fclose(file);
  if (status) {
    ogm_replay_free(&loaded);
    return status;
  }
  ogm_replay_free(replay);
  *replay = loaded;
  return 0;
}

uint32_t ogm_replay_mask(ogm_replay_t *replay, uint32_t tick) {
  while (replay->next < replay->count &&
         replay->records[replay->next].tick <= tick)
    replay->mask = replay->records[replay->next++].mask;
  return replay->mask;
}

void ogm_replay_free(ogm_replay_t *replay) {
  free(replay->records);
  *replay = (ogm_replay_t){0};
}
