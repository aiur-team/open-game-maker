cmake_minimum_required(VERSION 3.25)

set(retro_frame "${OUTPUT}/libretro-${MODE}.png")
set(native_frame "${OUTPUT}/native-${MODE}.png")
set(replay_args)
if(MODE STREQUAL "replay")
    set(replay "${OUTPUT}/dot-chase.ogmr")
    execute_process(
        COMMAND "${NODE}" "${CMAKE_CURRENT_LIST_DIR}/../../scripts/replay.mjs"
            txt2bin "${CMAKE_CURRENT_LIST_DIR}/../../test/fixtures/dot-chase.replay.txt" "${replay}"
        COMMAND_ERROR_IS_FATAL ANY
    )
    list(APPEND replay_args --replay "${replay}")
endif()

execute_process(
    COMMAND "${OGMRT}" "${FIXTURE}" --test-api --logical 640x480 ${replay_args}
        --ticks 300 --dump "299:${native_frame}"
    COMMAND_ERROR_IS_FATAL ANY
)
execute_process(
    COMMAND "${RUNNER}" "${CORE}" "${FIXTURE}" ${replay_args}
        --ticks 300 --dump "299:${retro_frame}"
    COMMAND_ERROR_IS_FATAL ANY
)
execute_process(
    COMMAND "${CMAKE_COMMAND}" -E compare_files "${native_frame}" "${retro_frame}"
    COMMAND_ERROR_IS_FATAL ANY
)
