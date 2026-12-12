#define _POSIX_C_SOURCE 200809L
#define _FILE_OFFSET_BITS 64

#include "fs_path.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static const int dir_flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC;

enum root_kind { ROOT_CARD, ROOT_APP, ROOT_RUN };

static const char *path_root(const char *path, size_t *matched,
                             enum root_kind *kind) {
  const char *names[] = {"OGM_ROOT", "OGM_APP", "OGM_RUN"};
  const char *root = NULL;
  *matched = 0;
  for (size_t i = 0; i < sizeof(names) / sizeof(names[0]); ++i) {
    const char *value = getenv(names[i]);
    if (!value || value[0] != '/')
      continue;
    size_t length = strlen(value);
    while (length > 1 && value[length - 1] == '/')
      --length;
    if (length > 1 && length > *matched && !strncmp(path, value, length) &&
        (path[length] == '\0' || path[length] == '/')) {
      root = value;
      *matched = length;
      *kind = (enum root_kind)i;
    }
  }
  return root;
}

static bool subtree(const char *path, const char *dir) {
  size_t length = strlen(dir);
  return !strncmp(path, dir, length) && (!path[length] || path[length] == '/');
}

static bool game_id(const char *path) {
  size_t prefix = strspn(path, "abcdefghijklmnopqrstuvwxyz");
  if (prefix == 0 || prefix > 3 || path[prefix] != '_')
    return false;
  const char *id = path + prefix + 1;
  size_t length = strcspn(id, "/");
  if (length == 36)
    return strspn(id, "0123456789abcdef-") == length;
  return prefix == 1 && path[0] == 'g' && length == 26 &&
         *id >= '0' && *id <= '7' &&
         strspn(id, "0123456789ABCDEFGHJKMNPQRSTVWXYZ") == length;
}

/* The game host can maintain saves and signed scores. The updater's
 * credentials, downloads and boot files are reserved for the Player. */
static bool game_path_allowed(enum root_kind kind, const char *path, bool write,
                              bool create) {
  if (kind == ROOT_RUN)
    return !strcmp(path, "faults.log") ||
           (!write && (!strcmp(path, "session.json") ||
                       !strcmp(path, "clock-source")));
  if (kind == ROOT_APP)
    return !write;
  if (!write && (subtree(path, "games") || subtree(path, "runtime")))
    return true;
  if (create && !strcmp(path, "data"))
    return true;
  if (strncmp(path, "data/", 5))
    return false;
  const char *data = path + 5;
  if (game_id(data))
    return true;
  if (!strcmp(data, "device.json") || !strcmp(data, "device.key") ||
      !strcmp(data, "seq"))
    return true;
  if (write && !strcmp(data, "last-session.json"))
    return true;
  return !write &&
         (!strcmp(data, "profiles.json") || !strcmp(data, "profiles.json.bak") ||
          !strcmp(data, "player-settings.json") || !strcmp(data, "remote.json"));
}

static int normalize_relative(char *path) {
  char *out = path;
  for (char *part = path; *part;) {
    if (*part == '/') {
      ++part;
      continue;
    }
    size_t length = strcspn(part, "/");
    if (length == 2 && part[0] == '.' && part[1] == '.') {
      errno = ELOOP;
      return -1;
    }
    if (length != 1 || *part != '.') {
      if (out != path)
        *out++ = '/';
      memmove(out, part, length);
      out += length;
    }
    part += length;
  }
  *out = '\0';
  return 0;
}

static int open_dir(int parent, const char *name, bool create) {
  int fd = openat(parent, name, dir_flags | O_NOFOLLOW);
  if (fd < 0 && errno == ENOENT && create) {
    if (mkdirat(parent, name, 0777) < 0 && errno != EEXIST)
      return -1;
    fd = openat(parent, name, dir_flags | O_NOFOLLOW);
  }
  if (fd < 0 && errno == ENOTDIR) {
    struct stat info;
    errno = fstatat(parent, name, &info, AT_SYMLINK_NOFOLLOW) == 0 &&
                    S_ISLNK(info.st_mode)
                ? ELOOP
                : ENOTDIR;
  }
  return fd;
}

int ogm_fs_resolve(const char *path, bool write, bool create_parents,
                   ogm_fs_path *target) {
  size_t length;
  enum root_kind kind = ROOT_CARD;
  const char *root = path_root(path, &length, &kind);
  if (!root) {
    errno = ELOOP;
    return -1;
  }
  char *relative = strdup(path + length);
  if (!relative)
    return -1;
  *target = (ogm_fs_path){.parent = -1, .relative = relative};
  if (normalize_relative(relative) < 0)
    goto fail;
  const char *game_session = getenv("OGM_GAME_SESSION");
  if (game_session && !strcmp(game_session, "1") &&
      !game_path_allowed(kind, relative, write, create_parents)) {
    errno = ELOOP;
    goto fail;
  }

  target->parent = open(root, dir_flags);
  if (target->parent < 0)
    goto fail;
  target->is_root = !*relative;
  target->name = target->is_root ? "." : relative;
  for (char *part = relative, *slash; (slash = strchr(part, '/'));
       part = slash + 1) {
    *slash = '\0';
    int next = open_dir(target->parent, part, create_parents);
    if (next < 0)
      goto fail;
    close(target->parent);
    target->parent = next;
    target->name = slash + 1;
  }
  return 0;

fail:
  ogm_fs_path_close(target);
  return -1;
}

void ogm_fs_path_close(ogm_fs_path *path) {
  int error = errno;
  if (path->parent >= 0)
    close(path->parent);
  free(path->relative);
  errno = error;
}

int ogm_fs_stat(const ogm_fs_path *path, struct stat *info) {
  if (fstatat(path->parent, path->name, info, AT_SYMLINK_NOFOLLOW) < 0)
    return -1;
  if (S_ISLNK(info->st_mode)) {
    errno = ELOOP;
    return -1;
  }
  return 0;
}

int ogm_fs_mkdir(const ogm_fs_path *path) {
  int fd = open_dir(path->parent, path->name, true);
  if (fd < 0)
    return -1;
  return close(fd);
}

static int remove_entry(int parent, const char *name, bool recursive);

static int clear_dir(int parent, const char *name) {
  int fd = open_dir(parent, name, false);
  if (fd < 0)
    return -1;
  DIR *dir = fdopendir(fd);
  if (!dir) {
    int error = errno;
    close(fd);
    errno = error;
    return -1;
  }
  int error = 0;
  for (;;) {
    errno = 0;
    struct dirent *entry = readdir(dir);
    if (!entry) {
      error = errno;
      break;
    }
    if (!strcmp(entry->d_name, ".") || !strcmp(entry->d_name, ".."))
      continue;
    if (remove_entry(fd, entry->d_name, true) < 0) {
      error = errno;
      break;
    }
  }
  closedir(dir);
  if (error) {
    errno = error;
    return -1;
  }
  return 0;
}

static int remove_entry(int parent, const char *name, bool recursive) {
  struct stat info;
  if (fstatat(parent, name, &info, AT_SYMLINK_NOFOLLOW) < 0)
    return errno == ENOENT ? 0 : -1;
  bool directory = S_ISDIR(info.st_mode);
  if (directory && recursive && clear_dir(parent, name) < 0)
    return -1;
  return unlinkat(parent, name, directory ? AT_REMOVEDIR : 0);
}

int ogm_fs_remove(const ogm_fs_path *path, bool recursive) {
  struct stat info;
  if (path->is_root) {
    errno = ELOOP;
    return -1;
  }
  if (ogm_fs_stat(path, &info) < 0)
    return errno == ENOENT ? 0 : -1;
  return remove_entry(path->parent, path->name, recursive);
}
