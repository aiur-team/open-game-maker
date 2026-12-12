#include <malloc.h>
#include <stdlib.h>

#include "runtime.h"

static size_t usable_size(const void *ptr) {
  return ptr ? malloc_usable_size((void *)ptr) : 0;
}

// QuickJS owns the limit and arena policy. Measure the arena backing
// allocations to capture transient peaks between ticks without walking the GC
// object graph every frame.
static void track(ogm_rt_t *rt, void *ptr, size_t old_size) {
  rt->heap_bytes = rt->heap_bytes - old_size + usable_size(ptr);
  if (rt->peak_heap_bytes < rt->heap_bytes)
    rt->peak_heap_bytes = rt->heap_bytes;
}

static void *heap_calloc(void *opaque, size_t count, size_t size) {
  ogm_rt_t *rt = opaque;
  void *ptr = calloc(count, size);
  if (!ptr)
    rt->alloc_failed = true;
  track(rt, ptr, 0);
  return ptr;
}

static void *heap_malloc(void *opaque, size_t size) {
  ogm_rt_t *rt = opaque;
  void *ptr = malloc(size);
  if (!ptr)
    rt->alloc_failed = true;
  track(rt, ptr, 0);
  return ptr;
}

static void heap_free(void *opaque, void *ptr) {
  track(opaque, NULL, usable_size(ptr));
  free(ptr);
}

static void *heap_realloc(void *opaque, void *ptr, size_t size) {
  ogm_rt_t *rt = opaque;
  if (size == 0) {
    heap_free(rt, ptr);
    return NULL;
  }
  size_t old_size = usable_size(ptr);
  void *next = realloc(ptr, size);
  if (next)
    track(rt, next, old_size);
  else
    rt->alloc_failed = true;
  return next;
}

const JSMallocFunctions ogm_heap_allocator = {
    heap_calloc, heap_malloc, heap_free, heap_realloc, usable_size,
};
