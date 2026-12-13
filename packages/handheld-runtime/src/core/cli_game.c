#define _XOPEN_SOURCE 700

#include "cli_game.h"
#include "fb.h"
#include "quickjs.h"

#include <errno.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

static char *join_path(const char *dir, const char *entry) {
  size_t dir_len = strlen(dir);
  size_t entry_len = strlen(entry);
  if (entry_len > SIZE_MAX - 2 - dir_len)
    return NULL;
  size_t len = dir_len + entry_len + 2;
  char *path = malloc(len);
  if (path)
    snprintf(path, len, "%s/%s", dir, entry);
  return path;
}

static char *parent_path(const char *path) {
  const char *slash = strrchr(path, '/');
  if (!slash)
    return strdup(".");
  return strndup(path, slash == path ? 1 : (size_t)(slash - path));
}

static bool safe_entry(const char *entry) {
  if (!entry[0] || entry[0] == '/' || strpbrk(entry, "\\:"))
    return false;
  const char *part = entry;
  while (*part) {
    size_t length = strcspn(part, "/");
    if (!length || (length == 1 && *part == '.') ||
        (length == 2 && !strncmp(part, "..", 2)))
      return false;
    part += length;
    if (*part == '/')
      part++;
  }
  return part[-1] != '/';
}

static bool contains_entry(const char *dir, const char *entry) {
  size_t length = strlen(dir);
  return !strncmp(dir, entry, length) && (length == 1 || entry[length] == '/');
}

static bool dimension(JSContext *ctx, JSValueConst value, int *size) {
  double number;
  if (!JS_IsNumber(value) || JS_ToFloat64(ctx, &number, value) < 0 ||
      !(number >= 1 && number <= INT_MAX) || (int)number != number)
    return false;
  *size = (int)number;
  return true;
}

static bool parse_manifest(ogm_cli_game_t *game, const char *source,
                           size_t size, const char *path, bool portable,
                           bool explicit_size, char **entry) {
  JSRuntime *rt = JS_NewRuntime();
  if (!rt)
    return false;
  /* A manifest is data parsed before allocating the game heap. */
  JS_SetMemoryLimit(rt, 4 * 1024 * 1024);
  JSContext *ctx = JS_NewContext(rt);
  if (!ctx) {
    JS_FreeRuntime(rt);
    return false;
  }
  JSValue manifest = JS_ParseJSON(ctx, source, size, path);
  bool ok = JS_IsObject(manifest) && !JS_IsArray(manifest);
  if (ok) {
    JSValue item = JS_GetPropertyStr(ctx, manifest, "entry");
    if (!JS_IsUndefined(item)) {
      size_t length = 0;
      const char *name =
          JS_IsString(item) ? JS_ToCStringLen(ctx, &length, item) : NULL;
      ok = name && strlen(name) == length && safe_entry(name);
      if (ok) {
        *entry = strdup(name);
        ok = *entry != NULL;
      }
      if (name)
        JS_FreeCString(ctx, name);
    }
    JS_FreeValue(ctx, item);
  }
  if (ok && !explicit_size) {
    JSValue logical = JS_UNDEFINED;
    if (portable) {
      JSValue render = JS_GetPropertyStr(ctx, manifest, "render");
      if (JS_IsObject(render))
        logical = JS_GetPropertyStr(ctx, render, "logical");
      else if (JS_IsException(render))
        logical = JS_EXCEPTION;
      JS_FreeValue(ctx, render);
    }
    if (JS_IsUndefined(logical))
      logical = JS_GetPropertyStr(ctx, manifest, "logical");
    if (JS_IsObject(logical)) {
      JSValue w = JS_GetPropertyStr(ctx, logical, "w");
      JSValue h = JS_GetPropertyStr(ctx, logical, "h");
      ok = dimension(ctx, w, &game->w) && dimension(ctx, h, &game->h) &&
           ogm_fb_valid_size(game->w, game->h);
      JS_FreeValue(ctx, w);
      JS_FreeValue(ctx, h);
    } else
      ok = JS_IsUndefined(logical);
    JS_FreeValue(ctx, logical);
  }
  JS_FreeValue(ctx, manifest);
  JS_FreeContext(ctx);
  JS_FreeRuntime(rt);
  return ok;
}

static bool load_manifest(ogm_cli_game_t *game, const char *path,
                          bool portable, bool explicit_size, char **entry) {
  FILE *file = fopen(path, "rb");
  if (!file)
    return false;
  struct stat info;
  /* Export manifests contain metadata and a file ledger, not asset bytes. */
  bool ok = fstat(fileno(file), &info) == 0 && S_ISREG(info.st_mode) &&
            info.st_size >= 0 && info.st_size <= 1024 * 1024;
  if (ok) {
    size_t size = (size_t)info.st_size;
    char *source = malloc(size + 1);
    if (source && fread(source, 1, size, file) == size && fgetc(file) == EOF &&
        !ferror(file)) {
      source[size] = '\0';
      ok = parse_manifest(game, source, size, path, portable, explicit_size,
                          entry);
    } else {
      ok = false;
    }
    free(source);
  }
  fclose(file);
  return ok;
}

static int resolve_directory(ogm_cli_game_t *game, const char *dir,
                             bool explicit_size) {
  game->dir = realpath(dir, NULL);
  if (!game->dir) {
    perror(dir);
    return 1;
  }
  const char *names[] = {"ogmpak.json", "portable.json"};
  bool portable = false;
  char *entry = NULL;
  for (size_t i = 0; i < sizeof(names) / sizeof(*names); i++) {
    char *path = join_path(game->dir, names[i]);
    if (!path)
      return 1;
    struct stat info;
    if (lstat(path, &info) != 0 && errno == ENOENT) {
      free(path);
      continue;
    }
    char *resolved = realpath(path, NULL);
    portable = i == 1;
    bool ok = resolved && contains_entry(game->dir, resolved) &&
              stat(resolved, &info) == 0 && S_ISREG(info.st_mode) &&
              load_manifest(game, resolved, portable, explicit_size, &entry);
    free(resolved);
    if (!ok)
      fprintf(stderr, "ogmrt: invalid game manifest: %s\n", path);
    free(path);
    if (!ok) {
      free(entry);
      return 1;
    }
    break;
  }
  char *candidate = join_path(game->dir, entry ? entry : "game.js");
  if (candidate && portable) {
    struct stat info;
    if (lstat(candidate, &info) != 0 && errno == ENOENT) {
      // Raw mini exports keep the entry and its assets under game/.
      char *subdir = join_path(game->dir, "game");
      free(candidate);
      candidate = subdir ? join_path(subdir, entry ? entry : "game.js") : NULL;
      free(subdir);
    }
  }
  free(entry);
  if (!candidate)
    return 1;
  game->entry = realpath(candidate, NULL);
  struct stat info;
  bool ok = game->entry && contains_entry(game->dir, game->entry) &&
            stat(game->entry, &info) == 0 && S_ISREG(info.st_mode);
  if (!ok)
    fprintf(stderr, "ogmrt: game entry must be a bundle file: %s\n", candidate);
  free(candidate);
  if (ok && portable) {
    char *asset_dir = parent_path(game->entry);
    if (!asset_dir)
      return 1;
    free(game->dir);
    game->dir = asset_dir;
  }
  return ok ? 0 : 1;
}

int ogm_cli_game_resolve(ogm_cli_game_t *game, const char *dir,
                         const char *bundle, bool explicit_size) {
  if (dir)
    return resolve_directory(game, dir, explicit_size);
  game->entry = strdup(bundle);
  game->dir = parent_path(bundle);
  if (!game->entry || !game->dir) {
    fprintf(stderr, "ogmrt: could not allocate bundle path\n");
    return 1;
  }
  return 0;
}

void ogm_cli_game_free(ogm_cli_game_t *game) {
  free(game->dir);
  free(game->entry);
}
