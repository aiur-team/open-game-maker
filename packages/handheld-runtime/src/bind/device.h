#ifndef OGM_BIND_DEVICE_H
#define OGM_BIND_DEVICE_H

#include "quickjs.h"

int ogm_bind_input(JSContext *ctx, JSValueConst ogm);
int ogm_bind_sys(JSContext *ctx, JSValueConst ogm);

#endif
