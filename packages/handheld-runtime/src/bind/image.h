#ifndef OGM_BIND_IMAGE_H
#define OGM_BIND_IMAGE_H

#include "gfx.h"
#include "ogm.h"
#include "quickjs.h"

int ogm_install_images(ogm_rt_t *rt);
JSValue ogm_decode_player_image(JSContext *ctx, JSValueConst self, int argc,
                                JSValueConst *argv);
const ogm_image_t *ogm_image_get(JSContext *ctx, JSValueConst value);

#endif
