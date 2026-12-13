add_executable(ogmrt-test-replay make_replay.c)
target_compile_features(ogmrt-test-replay PRIVATE c_std_11)
target_compile_options(ogmrt-test-replay PRIVATE -Wall -Wextra -Werror)

function(ogm_test name script)
  add_test(NAME "${name}" COMMAND "${CMAKE_COMMAND}"
    "-DRUNTIME=$<TARGET_FILE:ogmrt>"
    "-DMAKE_REPLAY=$<TARGET_FILE:ogmrt-test-replay>"
    "-DEMULATOR=$<TARGET_PROPERTY:ogmrt,CROSSCOMPILING_EMULATOR>"
    "-DSCRATCH=${CMAKE_CURRENT_BINARY_DIR}/${name}"
    "-DCASE=${name}"
    ${ARGN}
    -P "${CMAKE_CURRENT_SOURCE_DIR}/${script}.cmake")
  set_tests_properties("${name}" PROPERTIES TIMEOUT 120)
endfunction()

function(ogm_state_case name ticks state)
  ogm_test("${name}" run_scenario "-DTICKS=${ticks}" "-DEXPECTED_STATE=${state}" ${ARGN})
endfunction()

ogm_test(dot-chase run_fixture "-DLOGICAL=640x480" "-DREPLAY=dot-chase.replay.txt" "-DREPEATS=3")
ogm_test(frame-2x2 run_fixture "-DLOGICAL=2x2")
ogm_state_case(hooks 1 [=[{"a":1,"b":2}]=])
ogm_test(fingerprint-corpus run_scenario "-DEXPECTED_FILE=${CMAKE_CURRENT_SOURCE_DIR}/expected/fingerprint-corpus.json")
ogm_state_case(timers 10 [=[[ ["a",0], ["b",16.666666666666668], ["c",50], ["c",100] ]]=])
ogm_state_case(nested-timers 3 [=[[0,1,2]]=])
ogm_state_case(state-getter 1 [=[{"value":1}]=])
ogm_state_case(raf 60 [=[{"calls":60,"lastTs":983.3333333333334}]=])
ogm_state_case(async 16 [=[{"n":16,"jobs":16}]=])
ogm_state_case(date 61 [=[[1767225601000,1767225601000,true]]=])
ogm_state_case(module 12 [=[{"n":12}]=] "-DEXTENSION=mjs")
ogm_state_case(fetch 1 [=[{
  "data":{"level":3,"label":"café"},
  "denied":"TypeError: ogmrt: fetch only reads bundle files (../x)",
  "firstByte":123,"missing":[false,404],"status":200,"textMatches":true
}]=])

foreach(scenario IN ITEMS oom-startup oom-leak uncaught-error state-error hook-undefined module-rejection module-js seeded-random version
    replay-bad-magic replay-non-increasing replay-truncated pad-mapping dump-out-of-range
    malformed-memory game-launch game-ogmpak game-default-entry exit-request)
  ogm_test("${scenario}" run_cli)
endforeach()

add_executable(ogmrt-core-api core_api.c)
target_compile_options(ogmrt-core-api PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-core-api PRIVATE ogmcore)
add_test(
    NAME core-api
    COMMAND ogmrt-core-api "${CMAKE_CURRENT_SOURCE_DIR}/fixtures/core-api.js"
)
set_tests_properties(core-api PROPERTIES TIMEOUT 120)

add_executable(ogmrt-gfx-test c/gfx_test.c)
target_compile_options(ogmrt-gfx-test PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-gfx-test PRIVATE ogmcore)
add_test(NAME gfx-kernels COMMAND ogmrt-gfx-test)

file(GLOB conformance_pages CONFIGURE_DEPENDS RELATIVE "${CMAKE_CURRENT_SOURCE_DIR}/conformance"
  "${CMAKE_CURRENT_SOURCE_DIR}/conformance/*.js")
foreach(page IN LISTS conformance_pages)
  get_filename_component(name "${page}" NAME_WE)
  ogm_test("canvas-${name}" run_conformance "-DPAGE=${name}")
endforeach()

ogm_test(canvas-native-limits run_canvas_features)
# Hashes calculated from the exact RGB888 pixels after expanding RGB565.
ogm_test(canvas-present-640 run_canvas_features "-DSCREEN=640x480"
  "-DEXPECTED_FRAME=720b664127878acf5c03e3d2b042e40a56d97619e130c741c1795d834ef856a9")
ogm_test(canvas-present-752 run_canvas_features "-DSCREEN=752x560"
  "-DEXPECTED_FRAME=50377f4e51d811d83fa139291ecb8d1fb692eed948caa5de587965e8d05700ff")
ogm_test(canvas-present-rotate180 run_canvas_features "-DSCREEN=640x480" "-DROTATION=--rotate180"
  "-DEXPECTED_FRAME=058fb47929128f496c33c2ca84cf191a54b3b43bd272885e37526ed3f3f8cf3a")

ogm_test(platform-fs run_fs)
ogm_test(platform-game-fs run_game_fs)
ogm_test(platform-sys run_platform)
ogm_test(platform-audio-cli run_platform)
ogm_test(platform-input-replay run_platform)

find_program(OGM_TOOLS_NODE node)
find_program(OGM_TOOLS_TAR tar)
if(OGM_TOOLS_NODE AND OGM_TOOLS_TAR AND
   (NOT CMAKE_CROSSCOMPILING OR CMAKE_CROSSCOMPILING_EMULATOR))
  add_test(NAME platform-pak-tools COMMAND sh "${CMAKE_CURRENT_SOURCE_DIR}/tools/pak_test.sh"
      "$<TARGET_FILE:ogmrt>" ${CMAKE_CROSSCOMPILING_EMULATOR})
  set_tests_properties(platform-pak-tools PROPERTIES TIMEOUT 30)
endif()

add_executable(ogmrt-evdev-test input/evdev_test.c)
target_include_directories(ogmrt-evdev-test PRIVATE ../src/input)
target_compile_options(ogmrt-evdev-test PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-evdev-test PRIVATE ogmcore)
add_test(NAME platform-evdev COMMAND ogmrt-evdev-test)

add_executable(ogmrt-audio-out-test audio_out/sink_test.c)
target_include_directories(ogmrt-audio-out-test PRIVATE ../src/audio_out)
target_compile_options(ogmrt-audio-out-test PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-audio-out-test PRIVATE ogmcore)
add_test(NAME platform-audio-out COMMAND ogmrt-audio-out-test)

file(GLOB platform_presenters CONFIGURE_DEPENDS "../src/present/*.c")
foreach(backend IN ITEMS fbdev sdl2)
  add_executable(ogmrt-${backend}-test "present/${backend}_test.c" ${platform_presenters})
  target_include_directories(ogmrt-${backend}-test PRIVATE ../src/present)
  target_compile_options(ogmrt-${backend}-test PRIVATE -Wall -Wextra -Werror)
  target_link_libraries(ogmrt-${backend}-test PRIVATE ogmcore ${CMAKE_DL_LIBS})
  add_test(NAME platform-${backend} COMMAND ogmrt-${backend}-test)
endforeach()
target_compile_definitions(ogmrt-fbdev-test PRIVATE OGM_TEST_FB)
set_tests_properties(platform-sdl2 PROPERTIES SKIP_RETURN_CODE 77)

add_executable(ogmrt-cli-present-test present/cli_present_test.c ../src/core/cli_present.c)
target_include_directories(ogmrt-cli-present-test PRIVATE ../src/core ../src/gfx ../src/present)
target_compile_options(ogmrt-cli-present-test PRIVATE -Wall -Wextra -Werror)
add_test(NAME platform-cli-present COMMAND ogmrt-cli-present-test)

if(CMAKE_CROSSCOMPILING AND CMAKE_SYSROOT AND CMAKE_CROSSCOMPILING_EMULATOR)
  find_program(OGM_PACKAGE_NODE node)
  find_program(OGM_PACKAGE_TAR tar)
  find_program(OGM_PACKAGE_READELF readelf)
  find_program(OGM_PACKAGE_ZIP zip)
  find_program(OGM_PACKAGE_UNZIP unzip)
  if(OGM_PACKAGE_NODE AND OGM_PACKAGE_TAR AND OGM_PACKAGE_READELF AND OGM_PACKAGE_ZIP AND OGM_PACKAGE_UNZIP)
    list(GET CMAKE_CROSSCOMPILING_EMULATOR 0 ogm_package_qemu)
    add_test(NAME platform-miyoo-package COMMAND "${CMAKE_COMMAND}" -E env
      "QEMU_ARM=${ogm_package_qemu}" "OGM_PRESENTER=none"
      sh "${CMAKE_CURRENT_SOURCE_DIR}/pkg-run.sh" "$<TARGET_FILE:ogmrt>" "${CMAKE_SYSROOT}")
    set_tests_properties(platform-miyoo-package PROPERTIES TIMEOUT 120)
  endif()
endif()

add_executable(ogmrt-launch-manifest launch_manifest.c)
target_compile_options(ogmrt-launch-manifest PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-launch-manifest PRIVATE ogmcore)
add_test(
    NAME launch-manifest
    COMMAND ogmrt-launch-manifest "${CMAKE_CURRENT_SOURCE_DIR}/fixtures/launch/game"
)

ogm_state_case(structured-clone 1 [=[{"structuredClone":"passed"}]=])
ogm_test(worker-sync run_worker_sync)

add_executable(ogmrt-worker-latency worker_latency.c)
target_compile_options(ogmrt-worker-latency PRIVATE -Wall -Wextra -Werror)
target_link_libraries(ogmrt-worker-latency PRIVATE ogmcore)
add_test(
    NAME worker-latency
    COMMAND ogmrt-worker-latency "${CMAKE_CURRENT_SOURCE_DIR}/fixtures/worker-async.js"
)
set_tests_properties(worker-latency PROPERTIES TIMEOUT 15)
