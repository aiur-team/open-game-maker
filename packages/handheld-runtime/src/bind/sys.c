#define _DEFAULT_SOURCE

#include "device.h"
#include "runtime.h"
#include "sink.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <math.h>
#include <net/if.h>
#include <poll.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define HALL_VALUE "/sys/devices/soc0/soc/soc:hall-mh248/hallvalue"
#define WLAN_DIR "/sys/class/net/wlan0"
#define WLAN_STATE WLAN_DIR "/operstate"
#define AXP_TEST "/customer/app/axp_test"
#define RANDOM_DEVICE "/dev/urandom"

static bool prefixed(char *out, const char *root, const char *suffix) {
  int length = snprintf(out, PATH_MAX, "%s%s", root, suffix);
  return length >= 0 && length < PATH_MAX;
}

static bool device_path(JSContext *ctx, char *out, const char *path) {
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  const char *root = rt->test_api ? getenv("OGM_SYSROOT") : NULL;
  return prefixed(out, root ? root : "", path);
}

static bool env_path(char *out, const char *key, const char *suffix) {
  const char *dir = getenv(key);
  return dir && *dir && prefixed(out, dir, suffix);
}

static bool read_line(const char *path, char *out, size_t size) {
  FILE *f = fopen(path, "r");
  if (!f)
    return false;
  bool ok = fgets(out, (int)size, f) != NULL;
  fclose(f);
  if (ok)
    out[strcspn(out, "\r\n")] = '\0';
  return ok;
}

static JSValue lid(JSContext *ctx, JSValueConst this_val, int argc,
                   JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  char path[PATH_MAX], text[16];
  int state = -1;
  if (device_path(ctx, path, HALL_VALUE) &&
      read_line(path, text, sizeof(text))) {
    if (*text == '0' || *text == '1')
      state = *text - '0';
  }
  return JS_NewInt32(ctx, state);
}

static bool read_command_output(const char *path, char *text, size_t size) {
  if (access(path, X_OK) < 0)
    return false;
  int pipefd[2];
  if (pipe(pipefd) < 0)
    return false;
  pid_t pid = fork();
  if (pid == 0) {
    close(pipefd[0]);
    if (dup2(pipefd[1], STDOUT_FILENO) < 0)
      _exit(127);
    if (pipefd[1] != STDOUT_FILENO)
      close(pipefd[1]);
    execl(path, path, (char *)NULL);
    _exit(127);
  }
  close(pipefd[1]);

  double deadline = ogm_monotonic_ms() + 250;
  size_t used = 0;
  ssize_t n = -1;
  if (pid > 0) {
    while (used < size - 1) {
      double remaining = deadline - ogm_monotonic_ms();
      if (remaining <= 0)
        break;
      struct pollfd output = {.fd = pipefd[0], .events = POLLIN};
      int ready = poll(&output, 1, (int)remaining + 1);
      if (ready < 0 && errno == EINTR)
        continue;
      if (ready <= 0)
        break;
      n = read(pipefd[0], text + used, size - 1 - used);
      if (n < 0 && errno == EINTR)
        continue;
      if (n <= 0)
        break;
      used += (size_t)n;
    }
  }
  close(pipefd[0]);
  if (pid < 0)
    return false;
  int status;
  pid_t waited;
  while ((waited = waitpid(pid, &status, WNOHANG)) == 0 &&
         ogm_monotonic_ms() < deadline) {
    const struct timespec delay = {.tv_nsec = 1000000};
    nanosleep(&delay, NULL);
  }
  if (waited == 0) {
    kill(pid, SIGKILL);
    do {
      waited = waitpid(pid, &status, 0);
    } while (waited < 0 && errno == EINTR);
    return false;
  }
  text[used] = '\0';
  return n == 0 && used && waited == pid && WIFEXITED(status) &&
         WEXITSTATUS(status) == 0;
}

static void refresh_battery(ogm_rt_t *rt) {
  char path[PATH_MAX], text[4096];
  rt->battery_percent = -1;
  if (!device_path(rt->ctx, path, AXP_TEST) ||
      !read_command_output(path, text, sizeof(text)))
    return;

  JSContext *ctx = rt->ctx;
  JSValue parsed = JS_ParseJSON(ctx, text, strlen(text), AXP_TEST);
  if (JS_IsObject(parsed)) {
    JSValue percent = JS_GetPropertyStr(ctx, parsed, "battery");
    JSValue charging = JS_GetPropertyStr(ctx, parsed, "charging");
    double value;
    if (JS_IsNumber(percent) && JS_ToFloat64(ctx, &value, percent) == 0 &&
        value >= 0 && value <= 100 &&
        (JS_IsBool(charging) || JS_IsNumber(charging))) {
      rt->battery_percent = (int)value;
      rt->battery_charging = JS_ToBool(ctx, charging);
    }
    JS_FreeValue(ctx, percent);
    JS_FreeValue(ctx, charging);
  }
  JS_FreeValue(ctx, parsed);
  if (JS_HasException(ctx))
    JS_FreeValue(ctx, JS_GetException(ctx));
}

static JSValue battery(JSContext *ctx, JSValueConst this_val, int argc,
                       JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  double now = ogm_monotonic_ms();
  if (!rt->battery_until || now >= rt->battery_until) {
    rt->battery_until = now + 30000;
    refresh_battery(rt);
  }
  if (rt->battery_percent < 0)
    return JS_NULL;

  JSValue result = JS_NewObject(ctx);
  if (JS_IsException(result))
    return result;
  if (ogm_set_js_prop(ctx, result, "percent",
                      JS_NewInt32(ctx, rt->battery_percent)) < 0 ||
      ogm_set_js_prop(ctx, result, "charging",
                      JS_NewBool(ctx, rt->battery_charging)) < 0) {
    JS_FreeValue(ctx, result);
    return JS_EXCEPTION;
  }
  return result;
}

static const char *ipv4_address(char *out, size_t size) {
  int fd = socket(AF_INET, SOCK_DGRAM | SOCK_CLOEXEC, 0);
  if (fd < 0)
    return NULL;
  struct ifreq req = {.ifr_name = "wlan0"};
  int status = ioctl(fd, SIOCGIFADDR, &req);
  close(fd);
  if (status != 0)
    return NULL;
  struct sockaddr_in address;
  memcpy(&address, &req.ifr_addr, sizeof(address));
  return inet_ntop(AF_INET, &address.sin_addr, out, (socklen_t)size);
}

static JSValue net(JSContext *ctx, JSValueConst this_val, int argc,
                   JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  char path[PATH_MAX], text[32], address[INET_ADDRSTRLEN];
  struct stat info;
  bool present = device_path(ctx, path, WLAN_DIR) && stat(path, &info) == 0 &&
                 S_ISDIR(info.st_mode);
  bool up = present && device_path(ctx, path, WLAN_STATE) &&
            read_line(path, text, sizeof(text)) && !strcmp(text, "up");
  const char *ip = up ? ipv4_address(address, sizeof(address)) : NULL;
  JSValue result = JS_NewObject(ctx);
  if (JS_IsException(result))
    return result;
  if (ogm_set_js_prop(ctx, result, "iface", JS_NewString(ctx, "wlan0")) < 0 ||
      ogm_set_js_prop(ctx, result, "present", JS_NewBool(ctx, present)) < 0 ||
      ogm_set_js_prop(ctx, result, "up", JS_NewBool(ctx, up)) < 0 ||
      ogm_set_js_prop(ctx, result, "ip", ip ? JS_NewString(ctx, ip) : JS_NULL) <
          0) {
    JS_FreeValue(ctx, result);
    return JS_EXCEPTION;
  }
  return result;
}

static JSValue firmware(JSContext *ctx, JSValueConst this_val, int argc,
                        JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  const char *name = getenv("OGM_FIRMWARE");
  if (!name || !*name)
    name = "stock";
  char path[PATH_MAX], version[128];
  bool found = !strcmp(name, "stock") && env_path(path, "OGM_RUN", "/fw.txt") &&
               read_line(path, version, sizeof(version));
  if (!strcmp(name, "spruce")) {
    const char *root = getenv("OGM_ROOT");
    if (!root)
      root = "/mnt/SDCARD/OGM";
    size_t len = strlen(root);
    while (len && root[len - 1] == '/')
      len--;
    while (len && root[len - 1] != '/')
      len--;
    int written = len < PATH_MAX ? snprintf(path, sizeof(path),
                                            "%.*sspruce/spruce", (int)len, root)
                                 : -1;
    found = written > 0 && (size_t)written < sizeof(path) &&
            read_line(path, version, sizeof(version));
  }

  JSValue result = JS_NewObject(ctx);
  if (JS_IsException(result))
    return result;
  if (ogm_set_js_prop(ctx, result, "name", JS_NewString(ctx, name)) < 0 ||
      ogm_set_js_prop(ctx, result, "version",
                      found ? JS_NewString(ctx, version) : JS_NULL) < 0) {
    JS_FreeValue(ctx, result);
    return JS_EXCEPTION;
  }
  return result;
}

static JSValue env(JSContext *ctx, JSValueConst this_val, int argc,
                   JSValueConst *argv) {
  (void)this_val;
  if (!argc)
    return JS_NULL;
  size_t length;
  const char *key = JS_ToCStringLen(ctx, &length, argv[0]);
  if (!key)
    return JS_EXCEPTION;
  const char *value =
      !strncmp(key, "OGM_", 4) && strlen(key) == length ? getenv(key) : NULL;
  JS_FreeCString(ctx, key);
  return value ? JS_NewString(ctx, value) : JS_NULL;
}

static JSValue now_ms(JSContext *ctx, JSValueConst this_val, int argc,
                      JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  struct timespec now;
  if (clock_gettime(CLOCK_REALTIME, &now) < 0)
    return JS_ThrowInternalError(ctx, "clock_gettime: %s", strerror(errno));
  return JS_NewFloat64(ctx, (double)now.tv_sec * 1000 + now.tv_nsec / 1000000);
}

static JSValue random_bytes(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  double count = 0;
  if (argc && JS_ToFloat64(ctx, &count, argv[0]) < 0)
    return JS_EXCEPTION;
  if (!(count >= 0 && count <= 65536) || count != (size_t)count)
    return JS_ThrowRangeError(
        ctx, "random length must be an integer from 0 to 65536");

  JSValue length = JS_NewUint32(ctx, (uint32_t)count);
  JSValue bytes = JS_NewTypedArray(ctx, 1, &length, JS_TYPED_ARRAY_UINT8);
  if (JS_IsException(bytes) || !count)
    return bytes;
  JSValue buffer = JS_GetTypedArrayBuffer(ctx, bytes, NULL, NULL, NULL);
  size_t size = 0;
  uint8_t *data =
      JS_IsException(buffer) ? NULL : JS_GetArrayBuffer(ctx, &size, buffer);
  if (!data) {
    JS_FreeValue(ctx, buffer);
    JS_FreeValue(ctx, bytes);
    return JS_EXCEPTION;
  }

  int fd = open(RANDOM_DEVICE, O_RDONLY | O_CLOEXEC);
  size_t used = 0;
  int error = fd < 0 ? errno : 0;
  while (!error && used < size) {
    ssize_t n = read(fd, data + used, size - used);
    if (n < 0 && errno == EINTR)
      continue;
    if (n <= 0)
      error = n < 0 ? errno : EIO;
    else
      used += (size_t)n;
  }
  if (fd >= 0)
    close(fd);
  JS_FreeValue(ctx, buffer);
  if (error) {
    JS_FreeValue(ctx, bytes);
    return JS_ThrowInternalError(ctx, "urandom: %s", strerror(error));
  }
  return bytes;
}

static JSValue clock_synced(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  char path[PATH_MAX], source[16];
  return JS_NewBool(ctx, env_path(path, "OGM_RUN", "/clock-source") &&
                             read_line(path, source, sizeof(source)) &&
                             !strcmp(source, "ntp"));
}

static JSValue mem_available(JSContext *ctx) {
  char path[PATH_MAX], line[128];
  if (!device_path(ctx, path, "/proc/meminfo"))
    return JS_NULL;
  FILE *f = fopen(path, "r");
  if (!f)
    return JS_NULL;
  unsigned kb = 0;
  while (fgets(line, sizeof(line), f) &&
         sscanf(line, "MemAvailable: %u", &kb) != 1) {
  }
  fclose(f);
  return kb ? JS_NewUint32(ctx, kb) : JS_NULL;
}

static JSValue current_clock(JSContext *ctx) {
  const char *reader = getenv("OGM_BRINGUP_CLOCK_READER");
  char line[32], newline, extra;
  unsigned khz;
  if (!reader || *reader != '/' ||
      !read_command_output(reader, line, sizeof(line)) ||
      sscanf(line, "%u%c%c", &khz, &newline, &extra) != 2 || newline != '\n' ||
      !khz)
    return JS_NULL;
  return JS_NewFloat64(ctx, (double)khz / 1000);
}

static JSValue bringup_metrics(JSContext *ctx, JSValueConst this_val, int argc,
                               JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  if (!rt->bringup.started_ms)
    return JS_NULL;
  JSValue metrics = JS_NewObject(ctx);
  if (JS_IsException(metrics))
    return metrics;
  const char *presenter =
      rt->bringup.presenter ? rt->bringup.presenter : "none";
  bool oss = rt->audio_out && rt->audio_out != ogm_audio_null();
  if (ogm_set_js_prop(ctx, metrics, "workUnits",
                      JS_NewFloat64(ctx, (double)rt->work_units)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "memAvailableKb", mem_available(ctx)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "clockMHz", current_clock(ctx)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "presenter", JS_NewString(ctx, presenter)) <
          0 ||
      ogm_set_js_prop(ctx, metrics, "width",
                      JS_NewInt32(ctx, rt->bringup.width)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "height",
                      JS_NewInt32(ctx, rt->bringup.height)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "scale",
                      JS_NewInt32(ctx, rt->bringup.scale)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "rotate180",
                      JS_NewBool(ctx, rt->bringup.rotate180)) < 0 ||
      ogm_set_js_prop(ctx, metrics, "firstFrameMs",
                      rt->bringup.first_frame_ms
                          ? JS_NewFloat64(ctx, rt->bringup.first_frame_ms)
                          : JS_NULL) < 0 ||
      ogm_set_js_prop(ctx, metrics, "audioSink",
                      JS_NewString(ctx, oss ? "oss" : "null")) < 0) {
    JS_FreeValue(ctx, metrics);
    return JS_EXCEPTION;
  }
  return metrics;
}

static void pull_test_tone(void *user, int16_t *samples, int frames) {
  ogm_rt_t *rt = user;
  for (int frame = 0; frame < frames; frame++) {
    int16_t sample = 0;
    if (rt->bringup.tone_sample < rt->audio_sample_rate) {
      double angle =
          (2 * M_PI * 440 * rt->bringup.tone_sample) / rt->audio_sample_rate;
      sample = (int16_t)(2800 * sin(angle));
      rt->bringup.tone_sample++;
    }
    samples[2 * frame] = samples[2 * frame + 1] = sample;
  }
}

static JSValue bringup_tone(JSContext *ctx, JSValueConst this_val, int argc,
                            JSValueConst *argv) {
  (void)this_val;
  (void)argc;
  (void)argv;
  ogm_rt_t *rt = JS_GetContextOpaque(ctx);
  if (!rt->bringup.started_ms || !rt->audio_out ||
      rt->audio_out == ogm_audio_null())
    return JS_FALSE;
  if (!rt->bringup.tone_started)
    rt->bringup.tone_started =
        ogm_audio_out_start(rt->audio_out, pull_test_tone, rt);
  return JS_NewBool(ctx, rt->bringup.tone_started);
}

int ogm_bind_sys(JSContext *ctx, JSValueConst ogm) {
  static const JSCFunctionListEntry methods[] = {
      JS_CFUNC_DEF("lid", 0, lid),
      JS_CFUNC_DEF("battery", 0, battery),
      JS_CFUNC_DEF("net", 0, net),
      JS_CFUNC_DEF("firmware", 0, firmware),
      JS_CFUNC_DEF("env", 1, env),
      JS_CFUNC_DEF("nowMs", 0, now_ms),
      JS_CFUNC_DEF("random", 1, random_bytes),
      JS_CFUNC_DEF("clockSynced", 0, clock_synced),
      JS_CFUNC_DEF("bringupMetrics", 0, bringup_metrics),
      JS_CFUNC_DEF("bringupTone", 0, bringup_tone),
  };
  JSValue sys = JS_NewObject(ctx);
  if (JS_IsException(sys))
    return -1;
  if (JS_SetPropertyFunctionList(ctx, sys, methods,
                                 sizeof(methods) / sizeof(*methods)) < 0 ||
      ogm_set_js_prop(ctx, sys, "exit", JS_GetPropertyStr(ctx, ogm, "exit")) <
          0) {
    JS_FreeValue(ctx, sys);
    return -1;
  }
  return ogm_set_js_prop(ctx, ogm, "sys", sys);
}
