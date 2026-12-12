#ifndef OGM_CLI_PRESENT_H
#define OGM_CLI_PRESENT_H

#include "ogm.h"
#include "present.h"

typedef struct {
  ogm_present *backend;
  ogm_rt_t *runtime;
  ogm_fb_t *logical;
  uint16_t *pixels;
  int w;
  int h;
  int scale;
  int rotate180;
  bool fallback_fbdev;
  bool force_rotate;
} cli_present_t;

int cli_present_open(cli_present_t *display, const char *kind,
                     bool force_rotate);
int cli_present_attach(cli_present_t *display, ogm_rt_t *rt, const char *kind,
                       bool force_rotate);
void cli_present_close(cli_present_t *display);

#endif
