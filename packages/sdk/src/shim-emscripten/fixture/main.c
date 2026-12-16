#include <SDL3/SDL.h>
#include <emscripten/emscripten.h>
#include <stdio.h>
#include "../native/bridge.h"

static SDL_Renderer *renderer;
static SDL_AudioStream *audio;
static unsigned int draws;
static unsigned int key_downs;
static unsigned int key_ups;
static unsigned int pad_downs;
static unsigned int pad_ups;
static unsigned int audio_ticks;
static Sint16 pad_axis;
static float phase;
static const char save_path[] = "/ogm-save/checkpoint.dat";
static const char saved_marker[] = "sdl3-closed-checkpoint-v1\n";
static unsigned char restored[sizeof(saved_marker)];
static size_t restored_length;

static void save_game(void) {
    if (!SDL_CreateDirectory("/ogm-save")) return;
    FILE *file = fopen(save_path, "wb");
    if (!file) return;
    size_t written = fwrite(saved_marker, 1, sizeof(saved_marker) - 1, file);
    int closed = fclose(file);
    if (written == sizeof(saved_marker) - 1 && closed == 0) ogm_emscripten_checkpoint();
}

static void SDLCALL tone(void *unused, SDL_AudioStream *stream, int additional, int total) {
    (void)unused;
    (void)total;
    if (additional > 0) ++audio_ticks;
    while (additional >= (int)sizeof(float)) {
        float samples[128];
        int count = SDL_min((int)SDL_arraysize(samples), additional / (int)sizeof(float));
        for (int i = 0; i < count; ++i) {
            samples[i] = 0.03f * SDL_sinf(phase);
            phase += 0.057595865f;
            if (phase > 6.283185307f) phase -= 6.283185307f;
        }
        int bytes = count * (int)sizeof(float);
        if (!SDL_PutAudioStreamData(stream, samples, bytes)) return;
        additional -= bytes;
    }
}

static void tick(void) {
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        switch (event.type) {
            case SDL_EVENT_KEY_DOWN:
            case SDL_EVENT_KEY_UP:
                if (event.key.scancode == SDL_SCANCODE_SPACE && event.key.key == SDLK_SPACE) {
                    if (event.key.down) {
                        ++key_downs;
                        save_game();
                    } else ++key_ups;
                }
                break;
            case SDL_EVENT_GAMEPAD_BUTTON_DOWN:
            case SDL_EVENT_GAMEPAD_BUTTON_UP:
                if (event.gbutton.button == SDL_GAMEPAD_BUTTON_SOUTH) {
                    if (event.gbutton.down) ++pad_downs;
                    else ++pad_ups;
                }
                break;
            case SDL_EVENT_GAMEPAD_AXIS_MOTION:
                if (event.gaxis.axis == SDL_GAMEPAD_AXIS_LEFTX) pad_axis = event.gaxis.value;
                break;
            default:
                break;
        }
    }

    SDL_SetRenderDrawColor(renderer, 20, 31, 48, 255);
    SDL_RenderClear(renderer);
    SDL_SetRenderDrawColor(renderer, 72, 207, 173, 255);
    SDL_FRect bar = { 24.0f + (float)(draws % 200), 60.0f, 45.0f, 48.0f };
    SDL_RenderFillRect(renderer, &bar);
    ++draws;
    SDL_RenderPresent(renderer);
}

EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_draws(void) { return draws; }
EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_key_downs(void) { return key_downs; }
EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_key_ups(void) { return key_ups; }
EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_pad_downs(void) { return pad_downs; }
EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_pad_ups(void) { return pad_ups; }
EMSCRIPTEN_KEEPALIVE unsigned int ogm_fixture_audio_ticks(void) { return audio_ticks; }
EMSCRIPTEN_KEEPALIVE int ogm_fixture_pad_axis(void) { return pad_axis; }

EMSCRIPTEN_KEEPALIVE int ogm_fixture_physical_devices(void) {
    int count = 0;
    int physical = 0;
    SDL_JoystickID *devices = SDL_GetJoysticks(&count);
    for (int i = 0; devices && i < count; ++i) {
        if (!SDL_IsJoystickVirtual(devices[i])) ++physical;
    }
    SDL_free(devices);
    return physical;
}

EMSCRIPTEN_KEEPALIVE float ogm_fixture_gain(void) {
    return audio ? SDL_GetAudioDeviceGain(SDL_GetAudioStreamDevice(audio)) : -1.0f;
}

EMSCRIPTEN_KEEPALIVE int ogm_fixture_vfs_byte(int position) {
    if (position < 0) return -1;
    FILE *file = fopen("/fixture-seed.txt", "rb");
    if (!file) return -1;
    int value = fseek(file, position, SEEK_SET) == 0 ? fgetc(file) : EOF;
    fclose(file);
    return value;
}

EMSCRIPTEN_KEEPALIVE int ogm_fixture_restored_byte(int position) {
    return position >= 0 && (size_t)position < restored_length ? restored[position] : -1;
}

static void expose_fixture_probes(void) {
    EM_ASM({
        globalThis.ogmSdlFixture = Object.freeze({
            draws: Module['_ogm_fixture_draws'],
            keyDowns: Module['_ogm_fixture_key_downs'],
            keyUps: Module['_ogm_fixture_key_ups'],
            padDowns: Module['_ogm_fixture_pad_downs'],
            padUps: Module['_ogm_fixture_pad_ups'],
            audioTicks: Module['_ogm_fixture_audio_ticks'],
            padAxis: Module['_ogm_fixture_pad_axis'],
            physicalDevices: Module['_ogm_fixture_physical_devices'],
            gain: Module['_ogm_fixture_gain'],
            vfsByte: Module['_ogm_fixture_vfs_byte'],
            restoredByte: Module['_ogm_fixture_restored_byte']
        });
    });
}

int main(void) {
    SDL_Window *window;
    FILE *previous = fopen(save_path, "rb");
    if (previous) {
        restored_length = fread(restored, 1, sizeof(restored), previous);
        fclose(previous);
    }
    const SDL_AudioSpec spec = { .format = SDL_AUDIO_F32, .channels = 1, .freq = 48000 };
    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_AUDIO | SDL_INIT_GAMEPAD)) return 1;
    if (!SDL_CreateWindowAndRenderer("OGM SDL fixture", 320, 180, 0, &window, &renderer)) return 1;
    SDL_SetRenderLogicalPresentation(renderer, 320, 180, SDL_LOGICAL_PRESENTATION_LETTERBOX);
    audio = SDL_OpenAudioDeviceStream(SDL_AUDIO_DEVICE_DEFAULT_PLAYBACK, &spec, tone, NULL);
    if (!audio || !SDL_ResumeAudioStreamDevice(audio)) return 1;
    int count = 0;
    SDL_JoystickID *devices = SDL_GetGamepads(&count);
    SDL_Gamepad *gamepad = devices && count == 1 ? SDL_OpenGamepad(devices[0]) : NULL;
    SDL_free(devices);
    if (!gamepad) return 1;
    expose_fixture_probes();
    emscripten_set_main_loop(tick, 0, true);
    return 0;
}
