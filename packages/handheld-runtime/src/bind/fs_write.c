#define _POSIX_C_SOURCE 200809L
#define _FILE_OFFSET_BITS 64

#include "fs_path.h"

#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <unistd.h>

static int check_regular(const ogm_fs_path *path) {
  struct stat info;
  if (ogm_fs_stat(path, &info) < 0)
    return -1;
  if (!S_ISREG(info.st_mode)) {
    errno = S_ISDIR(info.st_mode) ? EISDIR : EINVAL;
    return -1;
  }
  return 0;
}

int ogm_fs_open_file(const ogm_fs_path *path, int flags, struct stat *info) {
  if (check_regular(path) < 0 && (errno != ENOENT || !(flags & O_CREAT)))
    return -1;
  int fd = openat(path->parent, path->name,
                  flags | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK, 0666);
  if (fd < 0)
    return -1;
  int status = fstat(fd, info);
  if (status == 0 && S_ISREG(info->st_mode) && info->st_size >= 0)
    return fd;
  int error = status < 0 ? errno : EINVAL;
  close(fd);
  errno = error;
  return -1;
}

static int write_and_sync(int fd, const unsigned char *bytes, size_t size) {
  while (size) {
    size_t chunk = size > (size_t)SSIZE_MAX ? (size_t)SSIZE_MAX : size;
    ssize_t n = write(fd, bytes, chunk);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0) {
      if (!n)
        errno = EIO;
      break;
    }
    bytes += n;
    size -= (size_t)n;
  }
  int error = size || fsync(fd) < 0 ? errno : 0;
  if (close(fd) < 0 && !error)
    error = errno;
  if (error) {
    errno = error;
    return -1;
  }
  return 0;
}

int ogm_fs_append(const ogm_fs_path *path, const unsigned char *bytes,
                  size_t size) {
  struct stat info;
  int fd = ogm_fs_open_file(path, O_WRONLY | O_CREAT | O_APPEND, &info);
  return fd < 0 ? -1 : write_and_sync(fd, bytes, size);
}

static char *with_suffix(const char *name, const char suffix[5]) {
  size_t length = strlen(name);
  char *result = malloc(length + 5);
  if (result) {
    memcpy(result, name, length);
    memcpy(result + length, suffix, 5);
  }
  return result;
}

static int replace_file(const ogm_fs_path *path, const char *tmp,
                        const char *backup, const unsigned char *bytes,
                        size_t size) {
  int dir = path->parent;
  int old_status = check_regular(path);
  if (old_status < 0 && errno != ENOENT)
    return -1;
  /* Remove a stale temp from an interrupted write. O_EXCL gives this write a
   * new file without truncating a symlink or hard link. */
  if (unlinkat(dir, tmp, 0) < 0 && errno != ENOENT)
    return -1;
  int fd = openat(dir, tmp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
  if (fd < 0)
    return -1;

  bool moved_old = false;
  if (write_and_sync(fd, bytes, size) < 0)
    goto fail;
  if (backup && old_status == 0) {
    if (renameat(dir, path->name, dir, backup) < 0)
      goto fail;
    moved_old = true;
    if (fsync(dir) < 0)
      goto fail;
  }
  if (renameat(dir, tmp, dir, path->name) < 0)
    goto fail;
  return fsync(dir);

fail: {
  int error = errno;
  if (moved_old)
    (void)renameat(dir, backup, dir, path->name);
  (void)unlinkat(dir, tmp, 0);
  (void)fsync(dir);
  errno = error;
  return -1;
}
}

int ogm_fs_write_atomic(const ogm_fs_path *path, const unsigned char *bytes,
                        size_t size, bool backup) {
  if (path->is_root) {
    errno = EISDIR;
    return -1;
  }

  char *tmp = with_suffix(path->name, ".tmp");
  char *bak = backup ? with_suffix(path->name, ".bak") : NULL;
  int result = -1;
  if (tmp && (!backup || bak)) {
    /* A directory lock serializes native writers without a separate lockfile
     * on the card. The temp name is reserved for this protocol. */
    if (flock(path->parent, LOCK_EX) == 0) {
      result = replace_file(path, tmp, bak, bytes, size);
      int error = errno;
      (void)flock(path->parent, LOCK_UN);
      errno = error;
    }
  }
  int error = errno;
  free(bak);
  free(tmp);
  errno = error;
  return result;
}
