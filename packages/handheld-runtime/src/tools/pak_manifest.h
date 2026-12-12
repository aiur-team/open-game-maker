#ifndef OGM_PAK_MANIFEST_H
#define OGM_PAK_MANIFEST_H

#include "sha256.h"

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

enum { PAK_PATH_MAX = 240, PAK_MANIFEST_MAX = 1024 * 1024 };

typedef struct {
  char *path;
  unsigned char hash[SHA256_BLOCK_SIZE];
  uint64_t size;
  bool seen;
} pak_file;

typedef struct {
  pak_file *files;
  size_t count;
  uint64_t bytes;
  char runtime_prefix[32];
} pak_manifest;

bool pak_path_valid(const char *path);
bool pak_manifest_read(pak_manifest *manifest, const char *json, size_t size,
                       bool runtime);
void pak_manifest_free(pak_manifest *manifest);
pak_file *pak_manifest_find(pak_manifest *manifest, const char *path);

#endif
