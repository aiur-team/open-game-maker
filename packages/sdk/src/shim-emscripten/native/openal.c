#include <AL/al.h>
#include <AL/alc.h>
#include <stdbool.h>
#include <stddef.h>

/* The Emscripten OpenAL port exposes the SOFT device hooks under these names. */
extern void emscripten_alcDevicePauseSOFT(ALCdevice *device);
extern void emscripten_alcDeviceResumeSOFT(ALCdevice *device);

static float volume = 1.0f;
static bool pause_audio;
static bool device_paused;
static ALCcontext *owned_context;
static ALCdevice *owned_device;

static void apply_audio(void) {
    if (!owned_context || !owned_device) return;
    if (alcGetCurrentContext() == owned_context) alListenerf(AL_GAIN, volume);
    if (pause_audio == device_paused) return;
    if (pause_audio) emscripten_alcDevicePauseSOFT(owned_device);
    else emscripten_alcDeviceResumeSOFT(owned_device);
    device_paused = pause_audio;
}

ALCboolean __real_alcMakeContextCurrent(ALCcontext *context);
void __real_alcDestroyContext(ALCcontext *context);
ALCboolean __real_alcCloseDevice(ALCdevice *device);
ALCboolean __wrap_alcMakeContextCurrent(ALCcontext *context) {
    /* The pinned OpenAL profile supports one game-owned playback context. */
    if (context && owned_context && context != owned_context) return ALC_FALSE;
    ALCboolean result = __real_alcMakeContextCurrent(context);
    if (result && context) {
        owned_context = context;
        owned_device = alcGetContextsDevice(context);
        apply_audio();
    }
    return result;
}

void __wrap_alcDestroyContext(ALCcontext *context) {
    __real_alcDestroyContext(context);
    if (owned_context == context) owned_context = NULL;
}

ALCboolean __wrap_alcCloseDevice(ALCdevice *device) {
    if (device == owned_device && device_paused) {
        emscripten_alcDeviceResumeSOFT(device);
        device_paused = false;
    }
    ALCboolean result = __real_alcCloseDevice(device);
    if (result && device == owned_device) owned_device = NULL;
    return result;
}

void ogm_openal_audio(float gain, bool paused) {
    volume = gain;
    pause_audio = paused;
    apply_audio();
}

void ogm_openal_dispose(void) {
    if (owned_context) {
        __real_alcMakeContextCurrent(NULL);
        __wrap_alcDestroyContext(owned_context);
    }
    if (owned_device) __wrap_alcCloseDevice(owned_device);
}
