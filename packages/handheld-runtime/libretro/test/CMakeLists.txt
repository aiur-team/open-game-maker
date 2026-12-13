add_executable(ogm-retro-abi abi.c)
target_include_directories(ogm-retro-abi SYSTEM PRIVATE ../vendor)
target_compile_options(ogm-retro-abi PRIVATE -Wall -Wextra -Werror)
target_compile_definitions(ogm-retro-abi PRIVATE OGM_LIBRETRO_TEST_API=$<BOOL:${OGM_LIBRETRO_TEST_API}>)
target_link_libraries(ogm-retro-abi PRIVATE ogm_libretro)
add_test(NAME libretro-abi COMMAND ogm-retro-abi "${CMAKE_CURRENT_SOURCE_DIR}/pad.js")

if(OGM_LIBRETRO_TEST_API)
    find_program(NODE_EXECUTABLE node REQUIRED)
    find_program(RETROARCH_EXECUTABLE retroarch)
    find_program(FFMPEG_EXECUTABLE ffmpeg)
    set(fixture "${CMAKE_CURRENT_SOURCE_DIR}/../../test/fixtures/dot-chase.js")
    set(common
        "-DOGMRT=$<TARGET_FILE:ogmrt>"
        "-DFIXTURE=${fixture}"
        "-DOUTPUT=${CMAKE_CURRENT_BINARY_DIR}"
    )

    foreach(mode IN ITEMS replay no-input)
        add_test(NAME "libretro-${mode}"
            COMMAND "${CMAKE_COMMAND}" ${common}
                "-DMODE=${mode}"
                "-DRUNNER=$<TARGET_FILE:ogm-retro-run>"
                "-DCORE=$<TARGET_FILE:ogm_libretro>"
                "-DNODE=${NODE_EXECUTABLE}"
                -P "${CMAKE_CURRENT_SOURCE_DIR}/parity.cmake"
        )
    endforeach()

    add_test(NAME libretro-reject-replay
        COMMAND "${CMAKE_COMMAND}" ${common}
            "-DRUNNER=$<TARGET_FILE:ogm-retro-run>"
            "-DCORE=$<TARGET_FILE:ogm_libretro>"
            "-DNODE=${NODE_EXECUTABLE}"
            -P "${CMAKE_CURRENT_SOURCE_DIR}/reject-replay.cmake"
    )

    add_test(NAME libretro-retroarch
        COMMAND "${CMAKE_COMMAND}" ${common}
            "-DCORE=$<TARGET_FILE:ogm_libretro>"
            "-DRETROARCH=${RETROARCH_EXECUTABLE}"
            "-DFFMPEG=${FFMPEG_EXECUTABLE}"
            -P "${CMAKE_CURRENT_SOURCE_DIR}/retroarch.cmake"
    )
    set_tests_properties(libretro-retroarch PROPERTIES
        SKIP_REGULAR_EXPRESSION "Requires RetroArch and FFmpeg"
        TIMEOUT 60
    )
endif()
