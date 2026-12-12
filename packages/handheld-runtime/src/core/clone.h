#ifndef OGM_CORE_CLONE_H
#define OGM_CORE_CLONE_H

#include "quickjs.h"

int ogm_install_clone(JSContext *ctx);

// The mailbox owns the returned malloc buffer and may free it on either thread.
uint8_t *ogm_clone_write(JSContext *ctx, JSValueConst value, size_t *length);
// Read only bytes from ogm_clone_write in this process.
JSValue ogm_clone_read(JSContext *ctx, const uint8_t *data, size_t length);

#endif
