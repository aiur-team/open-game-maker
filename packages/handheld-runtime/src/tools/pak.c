#define _GNU_SOURCE
#define _FILE_OFFSET_BITS 64

#include "pak.h"
#include "pak_manifest.h"
#include "fs_path.h"

#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>

enum {
  TAR_BLOCK = 512,
  TOOL_IO = 1,
  TOOL_FORMAT = 2,
  TOOL_CHECKSUM = 3,
  TOOL_SPACE = 4
};

typedef struct {
  char name[256 + 1];
  uint64_t size;
  mode_t mode;
} tar_member;

static bool zeros(const unsigned char *bytes, size_t size) {
  for (size_t i = 0; i < size; ++i)
    if (bytes[i] != 0)
      return false;
  return true;
}

static bool octal(const unsigned char *text, size_t length, uint64_t *out) {
  while (length && *text == ' ') {
    ++text;
    --length;
  }
  if (!length || *text < '0' || *text > '7')
    return false;
  uint64_t value = 0;
  while (length && *text >= '0' && *text <= '7') {
    value = 8 * value + (*text++ - '0');
    --length;
  }
  while (length) {
    if (*text != 0 && *text != ' ')
      return false;
    ++text;
    --length;
  }
  *out = value;
  return true;
}

/* Returns 1 for a member, 0 for the end record, or -1 for malformed data. */
static int read_header(FILE *archive, tar_member *member) {
  unsigned char header[TAR_BLOCK];
  if (fread(header, 1, sizeof(header), archive) != sizeof(header))
    return -1;
  if (zeros(header, sizeof(header))) {
    if (fread(header, 1, sizeof(header), archive) != sizeof(header) ||
        !zeros(header, sizeof(header)) || fgetc(archive) != EOF ||
        ferror(archive))
      return -1;
    return 0;
  }

  uint64_t expected, mode;
  unsigned checksum = 0;
  for (size_t i = 0; i < sizeof(header); ++i)
    checksum += i >= 148 && i < 156 ? ' ' : header[i];
  if (memcmp(header + 257, "ustar\0" "00", 8) ||
      (header[156] != '0' && header[156] != 0) ||
      !octal(header + 148, 8, &expected) || checksum != expected ||
      !octal(header + 124, 12, &member->size) ||
      !octal(header + 100, 8, &mode))
    return -1;

  const char *name = (const char *)header;
  const char *prefix = (const char *)header + 345;
  size_t name_length = strnlen(name, 100), prefix_length = strnlen(prefix, 155);
  if (!name_length)
    return -1;
  if (prefix_length) {
    memcpy(member->name, prefix, prefix_length);
    member->name[prefix_length++] = '/';
  }
  memcpy(member->name + prefix_length, name, name_length);
  member->name[prefix_length + name_length] = '\0';
  member->mode = mode & 0111 ? 0755 : 0644;
  return pak_path_valid(member->name) ? 1 : -1;
}

static bool read_padding(FILE *archive, uint64_t size) {
  unsigned char padding[TAR_BLOCK];
  size_t length = (TAR_BLOCK - size % TAR_BLOCK) % TAR_BLOCK;
  return fread(padding, 1, length, archive) == length && zeros(padding, length);
}

static int io_status(void) {
  return errno == ENOSPC ? TOOL_SPACE : TOOL_IO;
}

static int create_file(int root, char *path, mode_t mode) {
  const int flags = O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW;
  int dir = root;
  char *slash;
  while ((slash = strchr(path, '/'))) {
    *slash = '\0';
    if (mkdirat(dir, path, 0755) < 0 && errno != EEXIST) {
      if (dir != root)
        close(dir);
      return -1;
    }
    int next = openat(dir, path, flags);
    if (dir != root)
      close(dir);
    if (next < 0)
      return -1;
    dir = next;
    path = slash + 1;
  }
  int fd = openat(dir, path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, mode);
  if (dir != root)
    close(dir);
  return fd;
}

static int write_manifest(int root, const char *json, size_t size) {
  char name[] = "ogmpak.json";
  int fd = create_file(root, name, 0644);
  if (fd < 0)
    return io_status();
  FILE *out = fdopen(fd, "wb");
  if (!out) {
    close(fd);
    return TOOL_IO;
  }
  int status = fwrite(json, 1, size, out) == size ? 0 : io_status();
  if (fclose(out) != 0 && !status)
    status = io_status();
  return status;
}

static int write_member(FILE *archive, int root, char *path, mode_t mode,
                        const pak_file *file) {
  int fd = create_file(root, path, mode);
  if (fd < 0)
    return errno == EEXIST ? TOOL_FORMAT : io_status();
  FILE *out = fdopen(fd, "wb");
  if (!out) {
    close(fd);
    return TOOL_IO;
  }
  SHA256_CTX sha;
  sha256_init(&sha);
  unsigned char buffer[16 * 1024];
  int status = 0;
  uint64_t remaining = file->size;
  while (remaining) {
    size_t chunk = remaining < sizeof(buffer) ? (size_t)remaining : sizeof(buffer);
    if (fread(buffer, 1, chunk, archive) != chunk) {
      status = TOOL_CHECKSUM;
      break;
    }
    sha256_update(&sha, buffer, chunk);
    if (fwrite(buffer, 1, chunk, out) != chunk) {
      status = io_status();
      break;
    }
    remaining -= chunk;
  }
  unsigned char digest[SHA256_BLOCK_SIZE];
  sha256_final(&sha, digest);
  if (!status && (memcmp(digest, file->hash, sizeof(digest)) ||
                  !read_padding(archive, file->size)))
    status = TOOL_CHECKSUM;
  if (fclose(out) != 0 && !status)
    status = io_status();
  return status;
}

static int extract_members(FILE *archive, int root, pak_manifest *manifest) {
  const size_t prefix_length = strlen(manifest->runtime_prefix);
  size_t seen = 0;
  tar_member member;
  int header;
  while ((header = read_header(archive, &member)) > 0) {
    pak_file *file = pak_manifest_find(manifest, member.name);
    if (!file || file->seen || file->size != member.size)
      return TOOL_CHECKSUM;
    int status = write_member(archive, root, member.name + prefix_length,
                              prefix_length ? member.mode : 0644, file);
    if (status)
      return status;
    file->seen = true;
    ++seen;
  }
  if (header < 0)
    return TOOL_FORMAT;
  return seen == manifest->count ? 0 : TOOL_CHECKSUM;
}

static int extract(FILE *archive, uint64_t archive_size, const ogm_fs_path *dir) {
  tar_member first;
  if (read_header(archive, &first) != 1 || first.size > PAK_MANIFEST_MAX)
    return TOOL_FORMAT;
  bool runtime = !strcmp(first.name, "runtime.json");
  if (!runtime && strcmp(first.name, "ogmpak.json"))
    return TOOL_FORMAT;

  char *json = malloc((size_t)first.size + 1);
  if (!json)
    return TOOL_IO;
  json[first.size] = '\0';
  pak_manifest manifest = {0};
  int status = TOOL_FORMAT;
  if (fread(json, 1, first.size, archive) != first.size ||
      memchr(json, 0, first.size) || !read_padding(archive, first.size) ||
      !pak_manifest_read(&manifest, json, (size_t)first.size, runtime))
    goto done;
  uint64_t total_bytes = manifest.bytes + first.size;
  if (total_bytes > archive_size) {
    status = TOOL_CHECKSUM;
    goto done;
  }
  struct statvfs space;
  if (fstatvfs(dir->parent, &space) != 0) {
    status = io_status();
    goto done;
  }
  uint64_t block = space.f_frsize ? space.f_frsize : space.f_bsize;
  if (block && (total_bytes + block - 1) / block > space.f_bavail) {
    status = TOOL_SPACE;
    goto done;
  }
  if (mkdirat(dir->parent, dir->name, 0700) != 0) {
    status = io_status();
    goto done;
  }
  int root = openat(dir->parent, dir->name,
                    O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
  if (root < 0) {
    status = io_status();
  } else {
    status = runtime ? 0 : write_manifest(root, json, (size_t)first.size);
    if (!status)
      status = extract_members(archive, root, &manifest);
    if (!status && syncfs(root) < 0)
      status = io_status();
    close(root);
  }
  if (status)
    (void)ogm_fs_remove(dir, true);
done:
  pak_manifest_free(&manifest);
  free(json);
  return status;
}

static int unpak(const char *input, const char *output) {
  const char *slash = strrchr(output, '/');
  const char *leaf = slash ? slash + 1 : output;
  if (!*leaf || !strcmp(leaf, ".") || !strcmp(leaf, ".."))
    return TOOL_FORMAT;
  char *parent = slash ? strndup(output, slash == output ? 1 : (size_t)(slash - output))
                       : strdup(".");
  if (!parent)
    return TOOL_IO;
  int dir = open(parent, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
  free(parent);
  if (dir < 0)
    return io_status();
  int fd = open(input, O_RDONLY | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
  struct stat info;
  FILE *archive = fd >= 0 && fstat(fd, &info) == 0 && S_ISREG(info.st_mode)
                      ? fdopen(fd, "rb")
                      : NULL;
  ogm_fs_path destination = {.parent = dir, .name = leaf};
  int status = archive ? extract(archive, (uint64_t)info.st_size, &destination)
                       : TOOL_IO;
  if (archive)
    fclose(archive);
  else if (fd >= 0)
    close(fd);
  close(dir);
  return status;
}

static int set_clock(const char *date) {
  const char *format = "%a, %d %b %Y %H:%M:%S GMT";
  struct tm utc = {0};
  const char *end = strptime(date, format, &utc);
  if (!end || *end)
    return TOOL_FORMAT;
  time_t seconds = timegm(&utc);
  char canonical[30];
  if (seconds < 0 || !strftime(canonical, sizeof(canonical), format, &utc) ||
      strcmp(canonical, date))
    return TOOL_FORMAT;
  struct timeval now = {.tv_sec = seconds};
  if (settimeofday(&now, NULL) != 0) {
    perror("ogmrt: setclock");
    return TOOL_IO;
  }
  return 0;
}

int ogm_tool(int argc, char **argv) {
  if (argc == 5 && !strcmp(argv[2], "unpak")) {
    int status = unpak(argv[3], argv[4]);
    if (status)
      fprintf(stderr, "ogmrt: unpak failed (%d)\n", status);
    return status;
  }
  if (argc == 4 && !strcmp(argv[2], "setclock"))
    return set_clock(argv[3]);
  fputs("usage: ogmrt --tool unpak <pak> <directory> | --tool setclock <HTTP Date>\n",
        stderr);
  return TOOL_FORMAT;
}
