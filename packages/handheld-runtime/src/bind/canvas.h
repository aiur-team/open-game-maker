#ifndef OGM_BIND_CANVAS_H
#define OGM_BIND_CANVAS_H

#include "ogm.h"
#include "quickjs.h"

int ogm_install_canvas(ogm_rt_t *rt);
int ogm_mini_guard(JSContext *ctx, JSValueConst surface, const char *name);

#endif
