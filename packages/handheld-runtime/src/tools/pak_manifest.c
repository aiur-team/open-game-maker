#define _POSIX_C_SOURCE 200809L

#include "pak_manifest.h"
#include "quickjs.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

static bool path_char(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
         (c >= '0' && c <= '9') || c == '-' || c == '_';
}

/* Match the portable pak path contract, including the FAT32 constraints. */
bool pak_path_valid(const char *path) {
  size_t length = strlen(path);
  if (length > PAK_PATH_MAX || !path_char(*path))
    return false;
  for (const char *p = path + 1; *p; ++p) {
    if (*p == '/') {
      if (p[-1] == '.' || !path_char(p[1]))
        return false;
    } else if (!path_char(*p) && *p != '.') {
      return false;
    }
  }
  return path[length - 1] != '.';
}

static int hex_nibble(char digit) {
  if (digit >= '0' && digit <= '9')
    return digit - '0';
  if (digit >= 'a' && digit <= 'f')
    return digit - 'a' + 10;
  return -1;
}

static bool parse_hash(const char *text, size_t length,
                       unsigned char hash[SHA256_BLOCK_SIZE]) {
  if (length != 2 * SHA256_BLOCK_SIZE)
    return false;
  for (size_t i = 0; i < SHA256_BLOCK_SIZE; ++i) {
    int high = hex_nibble(text[2 * i]);
    int low = hex_nibble(text[2 * i + 1]);
    if (high < 0 || low < 0)
      return false;
    hash[i] = (unsigned char)(high * 16 + low);
  }
  return true;
}

static bool get_uint(JSContext *ctx, JSValueConst object, const char *key,
                     uint64_t *out) {
  JSValue value = JS_GetPropertyStr(ctx, object, key);
  double number;
  /* A standard ustar size has at most eleven octal digits. */
  bool ok = JS_IsNumber(value) && JS_ToFloat64(ctx, &number, value) == 0 &&
            number >= 0 && number <= 8589934591.0 &&
            number == (uint64_t)number;
  if (ok)
    *out = (uint64_t)number;
  JS_FreeValue(ctx, value);
  return ok;
}

static bool read_runtime_prefix(JSContext *ctx, JSValueConst root,
                                char prefix[32]) {
  JSValue value = JS_GetPropertyStr(ctx, root, "version");
  JSValue target_value = JS_GetPropertyStr(ctx, root, "target");
  size_t length = 0, target_length = 0;
  const char *version = JS_IsString(value)
                            ? JS_ToCStringLen(ctx, &length, value)
                            : NULL;
  const char *target = JS_IsString(target_value)
                           ? JS_ToCStringLen(ctx, &target_length, target_value)
                           : NULL;
  bool ok = version && length && length <= 15 && strlen(version) == length &&
            strspn(version, "0123456789.") == length &&
            pak_path_valid(version) && target && target_length == 10 &&
            !strcmp(target, "miyoo-mini");
  if (ok)
    snprintf(prefix, 32, "OGM/runtime/%s/", version);
  if (version)
    JS_FreeCString(ctx, version);
  if (target)
    JS_FreeCString(ctx, target);
  JS_FreeValue(ctx, target_value);
  JS_FreeValue(ctx, value);
  return ok;
}

static bool reserved_game_path(const char *path) {
  size_t root = strcspn(path, "/");
  return (root == 9 && !strncasecmp(path, "game.json", root)) ||
         (root == 11 && !strncasecmp(path, "ogmpak.json", root));
}

static bool read_file(JSContext *ctx, JSValueConst files, JSAtom atom,
                      const char *prefix, pak_file *file) {
  JSValue key = JS_AtomToValue(ctx, atom);
  JSValue entry = JS_GetProperty(ctx, files, atom);
  JSValue hash_value = JS_GetPropertyStr(ctx, entry, "sha256");
  size_t path_length = 0, hash_length = 0;
  const char *path = JS_IsString(key)
                         ? JS_ToCStringLen(ctx, &path_length, key)
                         : NULL;
  const char *hash = JS_IsString(hash_value)
                         ? JS_ToCStringLen(ctx, &hash_length, hash_value)
                         : NULL;
  bool ok = path && strlen(path) == path_length && pak_path_valid(path) &&
            (*prefix ? !strncmp(path, prefix, strlen(prefix))
                     : !reserved_game_path(path)) &&
            hash && parse_hash(hash, hash_length, file->hash) &&
            get_uint(ctx, entry, "size", &file->size);
  if (ok) {
    file->path = strdup(path);
    ok = file->path != NULL;
  }
  if (path)
    JS_FreeCString(ctx, path);
  if (hash)
    JS_FreeCString(ctx, hash);
  JS_FreeValue(ctx, hash_value);
  JS_FreeValue(ctx, entry);
  JS_FreeValue(ctx, key);
  return ok;
}

static int compare_files(const void *left, const void *right) {
  return strcasecmp(((const pak_file *)left)->path,
                    ((const pak_file *)right)->path);
}

pak_file *pak_manifest_find(pak_manifest *manifest, const char *path) {
  pak_file key = {.path = (char *)path};
  pak_file *file = bsearch(&key, manifest->files, manifest->count,
                          sizeof(*manifest->files), compare_files);
  return file && !strcmp(file->path, path) ? file : NULL;
}

static bool read_files(JSContext *ctx, JSValueConst root, pak_manifest *manifest) {
  JSValue files = JS_GetPropertyStr(ctx, root, "files");
  JSPropertyEnum *keys = NULL;
  uint32_t count = 0;
  bool ok = JS_IsObject(files) && !JS_IsArray(files) &&
            JS_GetOwnPropertyNames(ctx, &keys, &count, files,
                                   JS_GPN_STRING_MASK | JS_GPN_ENUM_ONLY) == 0 &&
            count > 0;
  if (ok) {
    manifest->files = calloc(count, sizeof(*manifest->files));
    ok = manifest->files != NULL;
  }
  if (ok)
    manifest->count = count;
  for (uint32_t i = 0; ok && i < count; ++i) {
    pak_file *file = &manifest->files[i];
    ok = read_file(ctx, files, keys[i].atom, manifest->runtime_prefix, file);
    manifest->bytes += file->size;
  }
  JS_FreePropertyEnum(ctx, keys, count);
  JS_FreeValue(ctx, files);
  if (!ok)
    return false;

  qsort(manifest->files, count, sizeof(*manifest->files), compare_files);
  for (size_t i = 1; i < count; ++i)
    if (compare_files(&manifest->files[i - 1], &manifest->files[i]) == 0)
      return false;
  return true;
}

bool pak_manifest_read(pak_manifest *manifest, const char *json, size_t size,
                       bool runtime) {
  JSRuntime *rt = JS_NewRuntime();
  if (!rt)
    return false;
  JS_SetMemoryLimit(rt, 8 * 1024 * 1024);
  JSContext *ctx = JS_NewContext(rt);
  if (!ctx) {
    JS_FreeRuntime(rt);
    return false;
  }
  JSValue root = JS_ParseJSON(ctx, json, size, "pak manifest");
  uint64_t version, size_bytes;
  bool ok = JS_IsObject(root) && !JS_IsArray(root) &&
            get_uint(ctx, root, "v", &version) && version == 1 &&
            (!runtime || read_runtime_prefix(ctx, root, manifest->runtime_prefix)) &&
            read_files(ctx, root, manifest) &&
            (runtime || (get_uint(ctx, root, "sizeBytes", &size_bytes) &&
                         size_bytes == manifest->bytes));
  JS_FreeValue(ctx, root);
  JS_FreeContext(ctx);
  JS_FreeRuntime(rt);
  return ok;
}

void pak_manifest_free(pak_manifest *manifest) {
  for (size_t i = 0; i < manifest->count; ++i)
    free(manifest->files[i].path);
  free(manifest->files);
}
