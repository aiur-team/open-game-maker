cmake_minimum_required(VERSION 3.25)

set(frame "${OUTPUT}/rejected-replay.png")
set(malformed "${OUTPUT}/malformed.ogmr")
set(unmapped "${OUTPUT}/unmapped.ogmr")
file(REMOVE "${frame}")
file(WRITE "${malformed}" "invalid replay")
file(WRITE "${OUTPUT}/unmapped.txt" "0 65536\n")
execute_process(
    COMMAND "${NODE}" "${CMAKE_CURRENT_LIST_DIR}/../../scripts/replay.mjs"
        txt2bin "${OUTPUT}/unmapped.txt" "${unmapped}"
    COMMAND_ERROR_IS_FATAL ANY
)
foreach(mode IN ITEMS malformed unmapped)
    execute_process(
        COMMAND "${RUNNER}" "${CORE}" "${FIXTURE}" --replay "${${mode}}"
            --ticks 1 --dump "0:${frame}"
        RESULT_VARIABLE result
        ERROR_VARIABLE diagnostic
    )
    if(mode STREQUAL "malformed")
        set(expected "replay: bad magic")
    else()
        set(expected "replay uses a button outside RetroPad")
    endif()
    if(NOT result STREQUAL "1" OR NOT diagnostic MATCHES "${expected}" OR EXISTS "${frame}")
        message(FATAL_ERROR "Unexpected result for ${mode} replay: ${result}, ${diagnostic}")
    endif()
endforeach()
