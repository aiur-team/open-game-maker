#define _GNU_SOURCE
#define _FILE_OFFSET_BITS 64

#include "fs.h"
#include "../../vendor/sha256/sha256.h"
#include "fs_path.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/statvfs.h>
#include <unistd.h>

typedef enum { PATH_ERROR = -1, PATH_OK, PATH_MISSING } path_status;

static JSValue fs_error(JSContext *ctx, const char *operation) {
  if (errno == ELOOP)
    return JS_ThrowRangeError(ctx, "path outside OGM roots");
  return JS_ThrowInternalError(ctx, "ogm.fs.%s: %s", operation,
                               strerror(errno));
}

static bool missing(void) { return errno == ENOENT || errno == ENOTDIR; }

static JSValueConst argument(int argc, JSValueConst *argv, int index) {
  return index < argc ? argv[index] : JS_UNDEFINED;
}

static path_status resolve(JSContext *ctx, const char *operation,
                           JSValueConst value, bool write, bool create,
                           ogm_fs_path *path) {
  if (!JS_IsString(value)) {
    JS_ThrowTypeError(ctx, "ogm.fs.%s requires a path string", operation);
    return PATH_ERROR;
  }
  size_t length;
  const char *raw = JS_ToCStringLen(ctx, &length, value);
  if (!raw)
    return PATH_ERROR;
  int result = -1;
  if (memchr(raw, '\0', length))
    errno = ELOOP;
  else
    result = ogm_fs_resolve(raw, write, create, path);
  int error = errno;
  JS_FreeCString(ctx, raw);
  errno = error;
  if (result == 0)
    return PATH_OK;
  if (missing())
    return PATH_MISSING;
  fs_error(ctx, operation);
  return PATH_ERROR;
}

static int open_entry(const ogm_fs_path *path, int flags) {
  return openat(path->parent, path->name, flags | O_CLOEXEC | O_NOFOLLOW);
}

static void close_fd(int fd) {
  int error = errno;
  close(fd);
  errno = error;
}

static void *resize_buffer(JSRuntime *rt, void *opaque, void *ptr,
                           size_t size) {
  (void)opaque;
  return js_realloc_rt(rt, ptr, size);
}

static JSValue read_file(JSContext *ctx, JSValueConst self, int argc,
                         JSValueConst *argv, int as_text) {
  (void)self;
  const char *operation = as_text ? "readText" : "readBytes";
  uint64_t offset = 0, count = UINT64_MAX;
  if (!as_text && ((argc > 1 && JS_ToIndex(ctx, &offset, argv[1]) < 0) ||
                   (argc > 2 && !JS_IsUndefined(argv[2]) &&
                    JS_ToIndex(ctx, &count, argv[2]) < 0)))
    return JS_EXCEPTION;

  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, operation, argument(argc, argv, 0), false, false, &path);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? JS_NULL : JS_EXCEPTION;

  struct stat info;
  int fd = ogm_fs_open_file(&path, O_RDONLY, &info);
  ogm_fs_path_close(&path);
  if (fd < 0)
    return missing() ? JS_NULL : fs_error(ctx, operation);
  uint64_t size = (uint64_t)info.st_size;
  uint64_t available = offset < size ? size - offset : 0;
  if (count > available)
    count = available;
  if (count > INT32_MAX) {
    close(fd);
    return JS_ThrowRangeError(ctx, "ogm.fs.%s result is too large", operation);
  }

  uint8_t *bytes = js_malloc(ctx, count ? (size_t)count : 1);
  if (!bytes) {
    close(fd);
    return JS_EXCEPTION;
  }
  size_t used = 0;
  while (used < count) {
    ssize_t n =
        pread(fd, bytes + used, (size_t)count - used, (off_t)(offset + used));
    if (n < 0 && errno == EINTR)
      continue;
    if (n < 0) {
      close_fd(fd);
      JSValue error = fs_error(ctx, operation);
      js_free(ctx, bytes);
      return error;
    }
    if (!n)
      break;
    used += (size_t)n;
  }
  close(fd);

  JSValue result = as_text ? JS_NewStringLen(ctx, (const char *)bytes, used)
                           : JS_NewArrayBuffer(ctx, bytes, used, 0,
                                               resize_buffer, NULL, false);
  if (as_text || JS_IsException(result))
    js_free(ctx, bytes);
  return result;
}

static JSValue stat_entry(JSContext *ctx, JSValueConst self, int argc,
                          JSValueConst *argv) {
  (void)self;
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, "stat", argument(argc, argv, 0), false, false, &path);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? JS_NULL : JS_EXCEPTION;
  struct stat info;
  int status = ogm_fs_stat(&path, &info);
  ogm_fs_path_close(&path);
  if (status < 0)
    return missing() ? JS_NULL : fs_error(ctx, "stat");

  JSValue result = JS_NewObject(ctx);
  if (JS_IsException(result))
    return result;
  double mtime_ms =
      (double)info.st_mtim.tv_sec * 1000 + info.st_mtim.tv_nsec / 1000000.0;
  if (JS_SetPropertyStr(ctx, result, "size",
                        JS_NewFloat64(ctx, (double)info.st_size)) < 0 ||
      JS_SetPropertyStr(ctx, result, "mtimeMs", JS_NewFloat64(ctx, mtime_ms)) <
          0 ||
      JS_SetPropertyStr(ctx, result, "isDir",
                        JS_NewBool(ctx, S_ISDIR(info.st_mode))) < 0) {
    JS_FreeValue(ctx, result);
    return JS_EXCEPTION;
  }
  return result;
}

static int visible_entry(const struct dirent *entry) {
  return strcmp(entry->d_name, ".") && strcmp(entry->d_name, "..");
}

static int compare_names(const struct dirent **a, const struct dirent **b) {
  return strcmp((*a)->d_name, (*b)->d_name);
}

static JSValue list_entries(JSContext *ctx, JSValueConst self, int argc,
                            JSValueConst *argv) {
  (void)self;
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, "list", argument(argc, argv, 0), false, false, &path);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? JS_NewArray(ctx) : JS_EXCEPTION;

  struct stat info;
  int status = ogm_fs_stat(&path, &info);
  int fd = status < 0 ? -1 : open_entry(&path, O_RDONLY | O_DIRECTORY);
  ogm_fs_path_close(&path);
  if (fd < 0)
    return missing() ? JS_NewArray(ctx) : fs_error(ctx, "list");
  struct dirent **entries;
  int count = scandirat(fd, ".", &entries, visible_entry, compare_names);
  close_fd(fd);
  if (count < 0)
    return fs_error(ctx, "list");

  JSValue result = JS_NewArray(ctx);
  for (int i = 0; i < count; ++i) {
    if (!JS_IsException(result)) {
      JSValue name = JS_NewString(ctx, entries[i]->d_name);
      if (JS_IsException(name) ||
          JS_SetPropertyUint32(ctx, result, (uint32_t)i, name) < 0) {
        JS_FreeValue(ctx, result);
        result = JS_EXCEPTION;
      }
    }
    free(entries[i]);
  }
  free(entries);
  return result;
}

static JSValue free_bytes(JSContext *ctx, JSValueConst self, int argc,
                          JSValueConst *argv) {
  (void)self;
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, "free", argument(argc, argv, 0), false, false, &path);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? fs_error(ctx, "free") : JS_EXCEPTION;
  struct stat info;
  int status = ogm_fs_stat(&path, &info);
  int fd = -1;
  if (status == 0) {
    if (S_ISDIR(info.st_mode))
      fd = open_entry(&path, O_RDONLY | O_DIRECTORY);
    else
      fd = ogm_fs_open_file(&path, O_RDONLY, &info);
  }
  ogm_fs_path_close(&path);
  if (fd < 0)
    return fs_error(ctx, "free");
  struct statvfs space;
  status = fstatvfs(fd, &space);
  close_fd(fd);
  return status < 0
             ? fs_error(ctx, "free")
             : JS_NewFloat64(ctx, (double)space.f_frsize * space.f_bavail);
}

static int option_enabled(JSContext *ctx, JSValueConst options,
                          const char *name) {
  if (JS_IsUndefined(options) || JS_IsNull(options))
    return 0;
  JSValue flag = JS_GetPropertyStr(ctx, options, name);
  if (JS_IsException(flag))
    return -1;
  int enabled = JS_ToBool(ctx, flag);
  JS_FreeValue(ctx, flag);
  return enabled;
}

static JSValue change_dir_entry(JSContext *ctx, JSValueConst self, int argc,
                                JSValueConst *argv, int remove) {
  (void)self;
  const char *operation = remove ? "remove" : "mkdirp";
  int recursive =
      remove ? option_enabled(ctx, argument(argc, argv, 1), "recursive") : 0;
  if (recursive < 0)
    return JS_EXCEPTION;
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, operation, argument(argc, argv, 0), true, !remove, &path);
  if (resolved != PATH_OK) {
    if (resolved == PATH_MISSING)
      return remove ? JS_UNDEFINED : fs_error(ctx, operation);
    return JS_EXCEPTION;
  }
  int status = remove ? ogm_fs_remove(&path, recursive) : ogm_fs_mkdir(&path);
  ogm_fs_path_close(&path);
  return status < 0 ? fs_error(ctx, operation) : JS_UNDEFINED;
}

static JSValue rename_entry(JSContext *ctx, JSValueConst self, int argc,
                            JSValueConst *argv) {
  (void)self;
  ogm_fs_path from, to;
  path_status resolved =
      resolve(ctx, "rename", argument(argc, argv, 0), true, false, &from);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? fs_error(ctx, "rename") : JS_EXCEPTION;
  resolved = resolve(ctx, "rename", argument(argc, argv, 1), true, false, &to);
  if (resolved != PATH_OK) {
    ogm_fs_path_close(&from);
    return resolved == PATH_MISSING ? fs_error(ctx, "rename") : JS_EXCEPTION;
  }

  struct stat info;
  int status = -1;
  if (from.is_root || to.is_root)
    errno = ELOOP;
  else if (ogm_fs_stat(&from, &info) == 0 &&
           (ogm_fs_stat(&to, &info) == 0 || errno == ENOENT))
    status = renameat(from.parent, from.name, to.parent, to.name);
  ogm_fs_path_close(&to);
  ogm_fs_path_close(&from);
  return status < 0 ? fs_error(ctx, "rename") : JS_UNDEFINED;
}

typedef struct {
  const char *text;
  JSValue buffer;
  const uint8_t *bytes;
  size_t size;
} file_data;

static void release_data(JSContext *ctx, file_data *data) {
  JS_FreeCString(ctx, data->text);
  JS_FreeValue(ctx, data->buffer);
}

static int parse_data(JSContext *ctx, JSValueConst value, file_data *data) {
  *data = (file_data){.buffer = JS_UNDEFINED};
  if (JS_IsString(value)) {
    data->text = JS_ToCStringLen(ctx, &data->size, value);
    data->bytes = (const uint8_t *)data->text;
    return data->bytes ? 0 : -1;
  }
  if (JS_IsArrayBuffer(value)) {
    data->bytes = JS_GetArrayBuffer(ctx, &data->size, value);
    return data->bytes ? 0 : -1;
  }
  if (JS_GetTypedArrayType(value) >= 0) {
    size_t offset, size;
    data->buffer =
        JS_GetTypedArrayBuffer(ctx, value, &offset, &data->size, NULL);
    if (JS_IsException(data->buffer))
      return -1;
    const uint8_t *bytes = JS_GetArrayBuffer(ctx, &size, data->buffer);
    if (!bytes)
      return -1;
    data->bytes = bytes + offset;
    return 0;
  }
  JS_ThrowTypeError(ctx,
                    "ogm.fs requires a string, ArrayBuffer, or typed array");
  return -1;
}

static JSValue write_file(JSContext *ctx, JSValueConst self, int argc,
                          JSValueConst *argv, int append) {
  (void)self;
  const char *operation = append ? "append" : "writeAtomic";
  int backup =
      append ? 0 : option_enabled(ctx, argument(argc, argv, 2), "backup");
  if (backup < 0)
    return JS_EXCEPTION;
  file_data data;
  if (parse_data(ctx, argument(argc, argv, 1), &data) < 0) {
    release_data(ctx, &data);
    return JS_EXCEPTION;
  }
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, operation, argument(argc, argv, 0), true, false, &path);
  JSValue result = JS_EXCEPTION;
  if (resolved == PATH_OK) {
    int status =
        append ? ogm_fs_append(&path, data.bytes, data.size)
               : ogm_fs_write_atomic(&path, data.bytes, data.size, backup);
    ogm_fs_path_close(&path);
    result = status < 0 ? fs_error(ctx, operation) : JS_UNDEFINED;
  } else if (resolved == PATH_MISSING)
    result = fs_error(ctx, operation);
  release_data(ctx, &data);
  return result;
}

static JSValue hash_file(JSContext *ctx, JSValueConst self, int argc,
                         JSValueConst *argv) {
  (void)self;
  ogm_fs_path path;
  path_status resolved =
      resolve(ctx, "sha256", argument(argc, argv, 0), false, false, &path);
  if (resolved != PATH_OK)
    return resolved == PATH_MISSING ? fs_error(ctx, "sha256") : JS_EXCEPTION;
  struct stat info;
  int fd = ogm_fs_open_file(&path, O_RDONLY, &info);
  ogm_fs_path_close(&path);
  if (fd < 0)
    return fs_error(ctx, "sha256");

  uint8_t block[64 * 1024], digest[SHA256_BLOCK_SIZE];
  SHA256_CTX sha;
  sha256_init(&sha);
  for (;;) {
    ssize_t n = read(fd, block, sizeof(block));
    if (n < 0 && errno == EINTR)
      continue;
    if (n < 0) {
      close_fd(fd);
      return fs_error(ctx, "sha256");
    }
    if (!n)
      break;
    sha256_update(&sha, block, (size_t)n);
  }
  close(fd);

  sha256_final(&sha, digest);
  const char digits[] = "0123456789abcdef";
  char hex[sizeof(digest) * 2];
  for (size_t i = 0; i < sizeof(digest); ++i) {
    hex[i * 2] = digits[digest[i] >> 4];
    hex[i * 2 + 1] = digits[digest[i] & 15];
  }
  return JS_NewStringLen(ctx, hex, sizeof(hex));
}

int ogm_bind_fs(JSContext *ctx, JSValueConst ogm) {
  static const JSCFunctionListEntry methods[] = {
      JS_CFUNC_MAGIC_DEF("readText", 1, read_file, 1),
      JS_CFUNC_MAGIC_DEF("readBytes", 3, read_file, 0),
      JS_CFUNC_MAGIC_DEF("writeAtomic", 3, write_file, 0),
      JS_CFUNC_MAGIC_DEF("append", 2, write_file, 1),
      JS_CFUNC_DEF("stat", 1, stat_entry),
      JS_CFUNC_DEF("list", 1, list_entries),
      JS_CFUNC_MAGIC_DEF("mkdirp", 1, change_dir_entry, 0),
      JS_CFUNC_DEF("rename", 2, rename_entry),
      JS_CFUNC_MAGIC_DEF("remove", 2, change_dir_entry, 1),
      JS_CFUNC_DEF("free", 1, free_bytes),
      JS_CFUNC_DEF("sha256", 1, hash_file),
  };
  JSValue fs = JS_NewObject(ctx);
  if (JS_IsException(fs))
    return -1;
  if (JS_SetPropertyFunctionList(ctx, fs, methods,
                                 sizeof(methods) / sizeof(methods[0])) < 0) {
    JS_FreeValue(ctx, fs);
    return -1;
  }
  return JS_SetPropertyStr(ctx, ogm, "fs", fs) < 0 ? -1 : 0;
}
