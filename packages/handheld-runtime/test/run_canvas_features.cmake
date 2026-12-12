include("${CMAKE_CURRENT_LIST_DIR}/common.cmake")

if(CASE STREQUAL "canvas-native-limits")
  file(COPY "${FIXTURES}/mini-limits.js" "${CMAKE_CURRENT_LIST_DIR}/conformance/assets/atlas-256.png"
    DESTINATION "${SCRATCH}")
  set(RUNTIME_ENV OGM_IMAGE_KB=256)
  run_runtime(0 "${SCRATCH}/mini-limits.js" --ticks 1)
  return()
endif()

set(RUNTIME_ENV --unset=OGM_IMAGE_KB)
set(frame "${SCRATCH}/screen.ppm")
file(REMOVE "${frame}")
run_runtime(0 "${FIXTURES}/present-colors.js" --logical 320x240 --ticks 1 --screen "${SCREEN}"
  --dump-screen "0:${frame}" ${ROTATION})
file(SHA256 "${frame}" hash)
if(NOT hash STREQUAL EXPECTED_FRAME)
  message(FATAL_ERROR "${CASE}: expected RGB565 screen hash ${EXPECTED_FRAME}, got ${hash}")
endif()
