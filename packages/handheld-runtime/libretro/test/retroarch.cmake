cmake_minimum_required(VERSION 3.25)

if(NOT RETROARCH OR NOT FFMPEG)
    message(STATUS "Requires RetroArch and FFmpeg")
    return()
endif()

set(smoke "${OUTPUT}/retroarch-smoke")
file(MAKE_DIRECTORY "${smoke}")
file(READ "${CMAKE_CURRENT_LIST_DIR}/retroarch.cfg" config)
file(WRITE "${smoke}/retroarch.cfg" "${config}"
    "savefile_directory = \"${smoke}\"\n"
    "savestate_directory = \"${smoke}\"\n"
    "cache_directory = \"${smoke}\"\n"
    "system_directory = \"${smoke}\"\n"
)
file(REMOVE "${smoke}/retroarch.png")
execute_process(
    COMMAND "${OGMRT}" "${FIXTURE}" --test-api --logical 640x480
        --ticks 300 --dump "299:${smoke}/native.png"
    COMMAND_ERROR_IS_FATAL ANY
)
execute_process(
    COMMAND "${RETROARCH}" -c "${smoke}/retroarch.cfg" -L "${CORE}" "${FIXTURE}"
        --max-frames=300 --max-frames-ss "--max-frames-ss-path=${smoke}/retroarch.png"
    WORKING_DIRECTORY "${smoke}"
    COMMAND_ERROR_IS_FATAL ANY
    TIMEOUT 45
)
foreach(source IN ITEMS native retroarch)
    execute_process(
        COMMAND "${FFMPEG}" -nostdin -y -v error -i "${smoke}/${source}.png"
            -frames:v 1 -f rawvideo -pix_fmt rgb24 "${smoke}/${source}.rgb"
        COMMAND_ERROR_IS_FATAL ANY
    )
endforeach()
execute_process(
    COMMAND "${CMAKE_COMMAND}" -E compare_files "${smoke}/native.rgb" "${smoke}/retroarch.rgb"
    COMMAND_ERROR_IS_FATAL ANY
)
