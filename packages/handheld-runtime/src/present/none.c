#include "present_internal.h"

#include <stdlib.h>

ogm_present *present_none_open(void) { return calloc(1, sizeof(ogm_present)); }
