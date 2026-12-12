#ifndef OGM_FS_PATH_H
#define OGM_FS_PATH_H

#include <stdbool.h>
#include <stddef.h>
#include <sys/stat.h>

typedef struct {
  int parent;
  char *relative;
  const char *name;
  bool is_root;
} ogm_fs_path;

/* Keep a descriptor to the parent directory and never follow links below a
 * root. ELOOP denotes a path that the filesystem binding disallows. */
int ogm_fs_resolve(const char *path, bool write, bool create_parents,
                   ogm_fs_path *target);
void ogm_fs_path_close(ogm_fs_path *path);
int ogm_fs_stat(const ogm_fs_path *path, struct stat *info);
int ogm_fs_open_file(const ogm_fs_path *path, int flags, struct stat *info);
int ogm_fs_append(const ogm_fs_path *path, const unsigned char *bytes,
                  size_t size);
int ogm_fs_write_atomic(const ogm_fs_path *path, const unsigned char *bytes,
                        size_t size, bool backup);
int ogm_fs_mkdir(const ogm_fs_path *path);
int ogm_fs_remove(const ogm_fs_path *path, bool recursive);

#endif
