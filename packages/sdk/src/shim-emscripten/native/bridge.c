#include <SDL3/SDL.h>
#include <emscripten/emscripten.h>
#include <emscripten/html5.h>
#include "bridge.h"

#ifdef __EMSCRIPTEN_PTHREADS__
#error The OGM Emscripten SDL profile requires a single main thread
#endif

static bool enable_virtual_pad;
static bool renderer_presenting;
static SDL_JoystickID virtual_id;
static SDL_Joystick *virtual_pad;

#ifdef OGM_AUDIO_OPENAL
void ogm_openal_audio(float gain, bool paused);
void ogm_openal_dispose(void);
#else
struct PlaybackDevice {
    SDL_AudioDeviceID id;
    SDL_AudioStream *simple_stream;
    bool paused_for_host;
    struct PlaybackDevice *next;
};

static struct PlaybackDevice *playback_devices;
static float volume = 1.0f;
static bool pause_audio;

static void update_audio(void) {
    for (struct PlaybackDevice *device = playback_devices; device; device = device->next) {
        SDL_SetAudioDeviceGain(device->id, volume);
        if (pause_audio && !SDL_AudioDevicePaused(device->id)) {
            device->paused_for_host = SDL_PauseAudioDevice(device->id);
        } else if (!pause_audio && device->paused_for_host && SDL_ResumeAudioDevice(device->id)) {
            device->paused_for_host = false;
        }
    }
}

static bool track_device(SDL_AudioDeviceID id, SDL_AudioStream *simple_stream) {
    if (!id || !SDL_IsAudioDevicePlayback(id)) return true;
    for (struct PlaybackDevice *device = playback_devices; device; device = device->next) {
        if (device->id == id) {
            if (simple_stream) device->simple_stream = simple_stream;
            return true;
        }
    }
    struct PlaybackDevice *device = SDL_malloc(sizeof(*device));
    if (!device) return SDL_OutOfMemory();
    *device = (struct PlaybackDevice){ .id = id, .simple_stream = simple_stream, .next = playback_devices };
    playback_devices = device;
    update_audio();
    return true;
}

static void forget_device(SDL_AudioDeviceID id, SDL_AudioStream *simple_stream) {
    for (struct PlaybackDevice **link = &playback_devices; *link; link = &(*link)->next) {
        struct PlaybackDevice *device = *link;
        if ((id && device->id == id) || (simple_stream && device->simple_stream == simple_stream)) {
            *link = device->next;
            SDL_free(device);
            return;
        }
    }
}

void __real_SDL_CloseAudioDevice(SDL_AudioDeviceID device);
void __real_SDL_DestroyAudioStream(SDL_AudioStream *stream);
SDL_AudioDeviceID __real_SDL_OpenAudioDevice(SDL_AudioDeviceID devid, const SDL_AudioSpec *spec);
SDL_AudioDeviceID __wrap_SDL_OpenAudioDevice(SDL_AudioDeviceID devid, const SDL_AudioSpec *spec) {
    SDL_AudioDeviceID device = __real_SDL_OpenAudioDevice(devid, spec);
    if (!track_device(device, NULL)) {
        __real_SDL_CloseAudioDevice(device);
        return 0;
    }
    return device;
}

SDL_AudioStream *__real_SDL_OpenAudioDeviceStream(SDL_AudioDeviceID devid, const SDL_AudioSpec *spec,
                                                 SDL_AudioStreamCallback callback, void *userdata);
SDL_AudioStream *__wrap_SDL_OpenAudioDeviceStream(SDL_AudioDeviceID devid, const SDL_AudioSpec *spec,
                                                 SDL_AudioStreamCallback callback, void *userdata) {
    SDL_AudioStream *stream = __real_SDL_OpenAudioDeviceStream(devid, spec, callback, userdata);
    if (stream && !track_device(SDL_GetAudioStreamDevice(stream), stream)) {
        __real_SDL_DestroyAudioStream(stream);
        return NULL;
    }
    return stream;
}

void __wrap_SDL_CloseAudioDevice(SDL_AudioDeviceID device) {
    forget_device(device, NULL);
    __real_SDL_CloseAudioDevice(device);
}

void __wrap_SDL_DestroyAudioStream(SDL_AudioStream *stream) {
    forget_device(0, stream);
    __real_SDL_DestroyAudioStream(stream);
}
#endif

static bool ensure_virtual_pad(void) {
    if (!enable_virtual_pad || virtual_pad || !(SDL_WasInit(SDL_INIT_GAMEPAD) & SDL_INIT_GAMEPAD)) return true;
    SDL_VirtualJoystickDesc desc;
    SDL_INIT_INTERFACE(&desc);
    desc.type = SDL_JOYSTICK_TYPE_GAMEPAD;
    desc.name = "OGM host controller";
    desc.naxes = SDL_GAMEPAD_AXIS_COUNT;
    desc.nbuttons = SDL_GAMEPAD_BUTTON_COUNT;
    desc.axis_mask = (1u << SDL_GAMEPAD_AXIS_COUNT) - 1;
    desc.button_mask = (1u << SDL_GAMEPAD_BUTTON_COUNT) - 1;
    virtual_id = SDL_AttachVirtualJoystick(&desc);
    if (virtual_id == 0) return false;
    virtual_pad = SDL_OpenJoystick(virtual_id);
    if (!virtual_pad) {
        SDL_DetachVirtualJoystick(virtual_id);
        virtual_id = 0;
        return false;
    }
    SDL_SetJoystickVirtualAxis(virtual_pad, SDL_GAMEPAD_AXIS_LEFT_TRIGGER, SDL_MIN_SINT16);
    SDL_SetJoystickVirtualAxis(virtual_pad, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER, SDL_MIN_SINT16);
    SDL_UpdateJoysticks();
    return true;
}

bool __real_SDL_Init(SDL_InitFlags flags);
bool __wrap_SDL_Init(SDL_InitFlags flags) {
    return __real_SDL_Init(flags) && ensure_virtual_pad();
}

bool __real_SDL_InitSubSystem(SDL_InitFlags flags);
bool __wrap_SDL_InitSubSystem(SDL_InitFlags flags) {
    return __real_SDL_InitSubSystem(flags) && ensure_virtual_pad();
}

/* SDL's Emscripten driver must see successful registration and zero physical devices. */
EMSCRIPTEN_RESULT __wrap_emscripten_sample_gamepad_data(void) {
    return EMSCRIPTEN_RESULT_SUCCESS;
}

int __wrap_emscripten_get_num_gamepads(void) {
    return 0;
}

EMSCRIPTEN_RESULT __wrap_emscripten_get_gamepad_status(int index, EmscriptenGamepadEvent *state) {
    (void)index;
    (void)state;
    return EMSCRIPTEN_RESULT_NO_DATA;
}

EMSCRIPTEN_RESULT __wrap_emscripten_set_gamepadconnected_callback_on_thread(
    void *user_data, bool capture, em_gamepad_callback_func callback, pthread_t thread) {
    (void)user_data;
    (void)capture;
    (void)callback;
    (void)thread;
    return EMSCRIPTEN_RESULT_SUCCESS;
}

EMSCRIPTEN_RESULT __wrap_emscripten_set_gamepaddisconnected_callback_on_thread(
    void *user_data, bool capture, em_gamepad_callback_func callback, pthread_t thread) {
    return __wrap_emscripten_set_gamepadconnected_callback_on_thread(user_data, capture, callback, thread);
}

/* The host supplies final backing pixels. SDL must neither multiply by raw DPR nor react to raw window resize. */
double __wrap_emscripten_get_device_pixel_ratio(void) {
    return 1.0;
}

EMSCRIPTEN_RESULT __wrap_emscripten_set_resize_callback_on_thread(
    const char *target, void *user_data, bool capture, em_ui_callback_func callback, pthread_t thread) {
    (void)target;
    (void)user_data;
    (void)capture;
    (void)callback;
    (void)thread;
    return EMSCRIPTEN_RESULT_SUCCESS;
}

static void frame_presented(void) {
    EM_ASM({ Module['ogmFramePresented'](); });
}

bool __real_SDL_RenderPresent(SDL_Renderer *renderer);
bool __wrap_SDL_RenderPresent(SDL_Renderer *renderer) {
    renderer_presenting = true;
    bool presented = __real_SDL_RenderPresent(renderer);
    renderer_presenting = false;
    if (presented) frame_presented();
    return presented;
}

bool __real_SDL_GL_SwapWindow(SDL_Window *window);
bool __wrap_SDL_GL_SwapWindow(SDL_Window *window) {
    bool presented = __real_SDL_GL_SwapWindow(window);
    if (presented && !renderer_presenting) frame_presented();
    return presented;
}

/* The engine calls this after flushing and closing its configured save files. */
void ogm_emscripten_checkpoint(void) {
    EM_ASM({ Module['ogmSaveCheckpoint'](); });
}

EMSCRIPTEN_KEEPALIVE void ogm_emscripten_configure(int use_virtual_pad) {
    enable_virtual_pad = use_virtual_pad != 0;
    /* The pinned SDL3 Emscripten port treats #none as no DOM keyboard listener. */
    SDL_SetHintWithPriority(SDL_HINT_EMSCRIPTEN_KEYBOARD_ELEMENT, "#none", SDL_HINT_OVERRIDE);
    SDL_SetHintWithPriority(SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR, "[data-ogm-emscripten-canvas]", SDL_HINT_OVERRIDE);
}

EMSCRIPTEN_KEEPALIVE void ogm_emscripten_pause(int paused) {
    if (paused) emscripten_pause_main_loop();
    else emscripten_resume_main_loop();
}

EMSCRIPTEN_KEEPALIVE int ogm_emscripten_audio_backend(void) {
#ifdef OGM_AUDIO_OPENAL
    return 1;
#else
    return 0;
#endif
}

EMSCRIPTEN_KEEPALIVE void ogm_emscripten_audio(float gain, int paused) {
#ifdef OGM_AUDIO_OPENAL
    ogm_openal_audio(gain, paused != 0);
#else
    volume = gain;
    pause_audio = paused != 0;
    update_audio();
#endif
}

EMSCRIPTEN_KEEPALIVE void ogm_emscripten_resize(int width, int height) {
    int count = 0;
    SDL_Window **windows = SDL_GetWindows(&count);
    if (windows && count == 1) SDL_SetWindowSize(windows[0], width, height);
    SDL_free(windows);
}

EMSCRIPTEN_KEEPALIVE void ogm_sdl_key(int scancode, unsigned int keycode, int down) {
    SDL_Event event = {0};
    SDL_Window *focused = SDL_GetKeyboardFocus();
    event.type = down ? SDL_EVENT_KEY_DOWN : SDL_EVENT_KEY_UP;
    event.key.windowID = focused ? SDL_GetWindowID(focused) : 0;
    event.key.scancode = (SDL_Scancode)scancode;
    event.key.key = (SDL_Keycode)keycode;
    event.key.down = down != 0;
    SDL_PushEvent(&event);
}

EMSCRIPTEN_KEEPALIVE void ogm_sdl_pad_button(int button, int down) {
    if (virtual_pad && SDL_SetJoystickVirtualButton(virtual_pad, button, down != 0)) SDL_UpdateJoysticks();
}

EMSCRIPTEN_KEEPALIVE void ogm_sdl_pad_axis(int axis, int value) {
    if (virtual_pad && SDL_SetJoystickVirtualAxis(virtual_pad, axis, (Sint16)value)) SDL_UpdateJoysticks();
}

EMSCRIPTEN_KEEPALIVE void ogm_emscripten_dispose(void) {
    emscripten_cancel_main_loop();
    ogm_emscripten_audio(0.0f, 1);
    if (virtual_pad) SDL_CloseJoystick(virtual_pad);
    if (virtual_id) SDL_DetachVirtualJoystick(virtual_id);
    virtual_pad = NULL;
    virtual_id = 0;
    SDL_Quit();
#ifdef OGM_AUDIO_OPENAL
    ogm_openal_dispose();
#else
    while (playback_devices) forget_device(playback_devices->id, NULL);
#endif
}
