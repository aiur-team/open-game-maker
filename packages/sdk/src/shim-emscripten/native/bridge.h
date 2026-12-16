#ifndef OGM_EMSCRIPTEN_BRIDGE_H
#define OGM_EMSCRIPTEN_BRIDGE_H

#ifdef __cplusplus
extern "C" {
#endif

/* Call after flushing and closing the game's configured MEMFS save files. */
void ogm_emscripten_checkpoint(void);

#ifdef __cplusplus
}
#endif

#endif
