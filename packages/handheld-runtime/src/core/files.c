#define _POSIX_C_SOURCE 200809L

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "cutils.h"
#include "runtime.h"

int ogm_set_bundle_dir(ogm_rt_t *rt, const char *path) {
  int fd = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (fd < 0) {
    fprintf(stderr, "ogmrt: bundle directory %s: %s\n", path, strerror(errno));
    return OGM_ERROR;
  }
  char *dir = strdup(path);
  if (!dir) {
    close(fd);
    return ogm_oom(rt, false);
  }
  if (rt->bundle_fd >= 0)
    close(rt->bundle_fd);
  free(rt->bundle_dir);
  rt->bundle_fd = fd;
  rt->bundle_dir = dir;
  return OGM_OK;
}

static bool regular_file_size(int fd, off_t *size) {
  struct stat statbuf;
  if (fstat(fd, &statbuf) < 0)
    return false;
  if (!S_ISREG(statbuf.st_mode) || statbuf.st_size < 0) {
    errno = EINVAL;
    return false;
  }
  *size = statbuf.st_size;
  return true;
}

static int read_exact(int fd, void *buffer, size_t size) {
  unsigned char *bytes = buffer;
  while (size > 0) {
    size_t chunk = size > (size_t)SSIZE_MAX ? (size_t)SSIZE_MAX : size;
    ssize_t n = read(fd, bytes, chunk);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0) {
      if (n == 0)
        errno = EIO;
      return -1;
    }
    bytes += n;
    size -= (size_t)n;
  }
  return 0;
}

int ogm_read_source(ogm_rt_t *rt, const char *path, char **source,
                    size_t *length) {
  int fd = open(path, O_RDONLY | O_CLOEXEC | O_NONBLOCK);
  off_t size;
  if (fd < 0 || !regular_file_size(fd, &size)) {
    fprintf(stderr, "ogmrt: %s: %s\n", path, strerror(errno));
    if (fd >= 0)
      close(fd);
    return OGM_ERROR;
  }
  if ((uintmax_t)size >= SIZE_MAX) {
    close(fd);
    return ogm_oom(rt, false);
  }
  char *data = js_malloc(rt->ctx, (size_t)size + 1);
  if (!data) {
    close(fd);
    return ogm_report_exception(rt);
  }
  int result = read_exact(fd, data, (size_t)size);
  int saved_errno = errno;
  close(fd);
  if (result < 0) {
    fprintf(stderr, "ogmrt: %s: %s\n", path, strerror(saved_errno));
    js_free(rt->ctx, data);
    return OGM_ERROR;
  }
  data[size] = '\0';
  *source = data;
  *length = (size_t)size;
  return OGM_OK;
}

static int open_asset(int root_fd, char *path) {
  int dir = root_fd;
  int fd;
  char *part = path;
  // Descend from the already-open bundle directory, refusing symlinks at every
  // level.
  for (;;) {
    char *slash = strchr(part, '/');
    if (slash)
      *slash = '\0';
    fd = openat(dir, part,
                O_RDONLY | O_CLOEXEC | O_NOFOLLOW |
                    (slash ? O_DIRECTORY : O_NONBLOCK));
    int open_error = errno;
    if (dir != root_fd)
      close(dir);
    errno = open_error;
    if (fd < 0 || !slash)
      return fd;
    dir = fd;
    part = slash + 1;
  }
}

static void *resize_asset(JSRuntime *rt, void *opaque, void *ptr, size_t size) {
  (void)opaque;
  return js_realloc_rt(rt, ptr, size);
}

// On failure, missing/unreadable paths can return -1 without a JS exception.
int ogm_open_bundle_asset(JSContext *ctx, JSValueConst value,
                          const char *operation, size_t *length_out) {
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  size_t length;
  const char *path = JS_ToCStringLen(ctx, &length, value);
  if (!path)
    return -1;
  if (path[0] == '/' || strstr(path, "..") || strchr(path, ':') ||
      strchr(path, '\\') || strlen(path) != length) {
    JS_ThrowTypeError(ctx, "ogmrt: %s only reads bundle files (%s)",
                      operation, path);
    JS_FreeCString(ctx, path);
    return -1;
  }
  char *relative = strdup(path);
  JS_FreeCString(ctx, path);
  if (!relative) {
    JS_ThrowOutOfMemory(ctx);
    return -1;
  }
  int fd = rt->bundle_fd < 0 ? -1 : open_asset(rt->bundle_fd, relative);
  int open_error = errno;
  free(relative);

  if (rt->bundle_fd < 0)
    return -1;
  if (fd < 0) {
    if (open_error != ENOENT && open_error != ENOTDIR && open_error != ELOOP)
      JS_ThrowTypeError(ctx, "ogmrt: could not open bundle file: %s",
                        strerror(open_error));
    return -1;
  }
  off_t size;
  if (!regular_file_size(fd, &size)) {
    int stat_error = errno;
    close(fd);
    if (stat_error != EINVAL)
      JS_ThrowTypeError(ctx, "ogmrt: could not stat bundle file: %s",
                        strerror(stat_error));
    return -1;
  }
  if (length_out && (uintmax_t)size > INT32_MAX) {
    close(fd);
    JS_ThrowOutOfMemory(ctx);
    return -1;
  }
  if (length_out)
    *length_out = (size_t)size;
  return fd;
}

JSValue ogm_read_asset(JSContext *ctx, JSValueConst this_val, int argc,
                       JSValueConst *argv) {
  (void)this_val;
  size_t size;
  int fd = ogm_open_bundle_asset(ctx, argc ? argv[0] : JS_UNDEFINED,
                                 "fetch", &size);
  if (fd < 0)
    return JS_HasException(ctx) ? JS_EXCEPTION : JS_NULL;
  uint8_t *bytes = js_malloc(ctx, size ? (size_t)size : 1);
  if (!bytes) {
    close(fd);
    return JS_EXCEPTION;
  }
  int read_result = read_exact(fd, bytes, (size_t)size);
  close(fd);
  if (read_result < 0) {
    js_free(ctx, bytes);
    return JS_ThrowTypeError(ctx, "ogmrt: could not read bundle file");
  }
  JSValue result =
      JS_NewArrayBuffer(ctx, bytes, (size_t)size, 0, resize_asset, NULL, false);
  if (JS_IsException(result))
    js_free(ctx, bytes);
  return result;
}

JSValue ogm_decode_text(JSContext *ctx, JSValueConst this_val, int argc,
                        JSValueConst *argv) {
  (void)this_val;
  size_t length;
  const uint8_t *bytes =
      JS_GetArrayBuffer(ctx, &length, argc ? argv[0] : JS_UNDEFINED);
  if (!bytes)
    return JS_EXCEPTION;
  if (length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf) {
    bytes += 3;
    length -= 3;
  }
  const uint8_t *end = bytes + length;
  for (const uint8_t *pos = bytes; pos < end;) {
    if (*pos < 0x80) {
      pos++;
      continue;
    }
    const uint8_t *next;
    uint32_t code = utf8_decode_len(pos, (size_t)(end - pos), &next);
    // Let the JS fallback apply browser replacement semantics to malformed
    // input.
    if (next == pos + 1 || (code >= 0xd800 && code <= 0xdfff))
      return JS_NULL;
    pos = next;
  }
  return JS_NewStringLen(ctx, (const char *)bytes, length);
}
