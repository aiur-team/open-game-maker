#ifndef OGM_LIBRETRO_JOYPAD_H
#define OGM_LIBRETRO_JOYPAD_H

#include <libretro.h>

/* RetroPad uses the SNES label layout. The runtime uses W3C physical indices. */
static const unsigned ogm_retro_standard_buttons[] = {
    RETRO_DEVICE_ID_JOYPAD_B,     RETRO_DEVICE_ID_JOYPAD_A,
    RETRO_DEVICE_ID_JOYPAD_Y,     RETRO_DEVICE_ID_JOYPAD_X,
    RETRO_DEVICE_ID_JOYPAD_L,     RETRO_DEVICE_ID_JOYPAD_R,
    RETRO_DEVICE_ID_JOYPAD_L2,    RETRO_DEVICE_ID_JOYPAD_R2,
    RETRO_DEVICE_ID_JOYPAD_SELECT, RETRO_DEVICE_ID_JOYPAD_START,
    RETRO_DEVICE_ID_JOYPAD_L3,    RETRO_DEVICE_ID_JOYPAD_R3,
    RETRO_DEVICE_ID_JOYPAD_UP,    RETRO_DEVICE_ID_JOYPAD_DOWN,
    RETRO_DEVICE_ID_JOYPAD_LEFT,  RETRO_DEVICE_ID_JOYPAD_RIGHT,
};

#define OGM_RETRO_BUTTON_COUNT                                                \
  (sizeof(ogm_retro_standard_buttons) / sizeof(ogm_retro_standard_buttons[0]))

#endif
