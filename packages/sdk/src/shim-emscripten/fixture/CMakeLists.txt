cmake_minimum_required(VERSION 3.20)
project(ogm_sdl_fixture C)

add_executable(ogm-sdl-fixture main.c)
include("../native/toolchain.cmake")
ogm_emscripten_sdl(ogm-sdl-fixture sdl3)
target_link_options(ogm-sdl-fixture PRIVATE
  "SHELL:--preload-file '${CMAKE_CURRENT_SOURCE_DIR}/seed.txt@/fixture-seed.txt'"
)
