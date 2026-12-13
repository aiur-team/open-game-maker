cmake_minimum_required(VERSION 3.25)
project(ogmrt VERSION 0.1.0 LANGUAGES C)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_C_EXTENSIONS OFF)

include(CTest)
option(OGM_SANITIZE "Enable address and undefined behavior sanitizers" OFF)
if(OGM_SANITIZE)
    add_compile_options(-fsanitize=address,undefined -fno-omit-frame-pointer)
    add_link_options(-fsanitize=address,undefined)
endif()

set(THREADS_PREFER_PTHREAD_FLAG ON)
find_package(Threads REQUIRED)

set(qjs_dir "${CMAKE_CURRENT_SOURCE_DIR}/vendor/quickjs-ng")
add_library(qjs_vendor STATIC
    "${qjs_dir}/quickjs.c"
    "${qjs_dir}/dtoa.c"
    "${qjs_dir}/libregexp.c"
    "${qjs_dir}/libunicode.c"
)
set_target_properties(qjs_vendor PROPERTIES C_EXTENSIONS ON)
target_compile_definitions(qjs_vendor PRIVATE _GNU_SOURCE)
target_compile_options(qjs_vendor PRIVATE -O2 -w -ffp-contract=off)
target_include_directories(qjs_vendor SYSTEM PUBLIC "${qjs_dir}")
target_link_libraries(qjs_vendor PUBLIC m Threads::Threads)

set(embedded_js "${CMAKE_CURRENT_BINARY_DIR}/gen/embedded_js.c")
add_custom_command(
    OUTPUT "${embedded_js}"
    COMMAND "${CMAKE_COMMAND}"
        "-DJS_DIR=${CMAKE_CURRENT_SOURCE_DIR}/js"
        "-DOUTPUT=${embedded_js}"
        -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/embed.cmake"
    DEPENDS cmake/embed.cmake js/prelude.js js/fingerprint.js js/audio.js
    VERBATIM
)

file(GLOB audio_sources CONFIGURE_DEPENDS "src/audio/*.c")
add_library(ogmaudio STATIC ${audio_sources})
target_compile_options(ogmaudio PRIVATE -Wall -Wextra -Werror -O2 -ffp-contract=off)
target_include_directories(ogmaudio PUBLIC src/audio)
target_include_directories(ogmaudio SYSTEM PRIVATE vendor/minimp3)
target_link_libraries(ogmaudio PUBLIC m)

file(GLOB core_sources CONFIGURE_DEPENDS "src/core/*.c")
list(REMOVE_ITEM core_sources "${CMAKE_CURRENT_SOURCE_DIR}/src/core/main.c")
file(GLOB bind_sources CONFIGURE_DEPENDS "src/bind/*.c")
add_library(ogmcore STATIC ${core_sources} ${bind_sources} "${embedded_js}")
target_compile_options(ogmcore PRIVATE -Wall -Wextra -Werror -O2 -ffp-contract=off)
target_include_directories(ogmcore PUBLIC src/core)
target_include_directories(ogmcore SYSTEM PRIVATE vendor/stb)
target_link_libraries(ogmcore PUBLIC qjs_vendor ogmaudio)

add_executable(ogmrt src/core/main.c)
target_compile_options(ogmrt PRIVATE -Wall -Wextra -Werror -O2 -ffp-contract=off)
target_link_libraries(ogmrt PRIVATE ogmcore)

if(BUILD_TESTING)
    add_subdirectory(test)
endif()
