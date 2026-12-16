# Include this profile after creating a target in an Emscripten CMake build.
function(ogm_emscripten_sdl target audio)
  if(NOT CMAKE_SYSTEM_NAME STREQUAL "Emscripten")
    message(FATAL_ERROR "The OGM SDL shim requires an Emscripten CMake toolchain")
  endif()
  if(NOT audio STREQUAL "sdl3" AND NOT audio STREQUAL "openal")
    message(FATAL_ERROR "Use the sdl3 or openal audio profile")
  endif()

  set(native "${CMAKE_CURRENT_FUNCTION_LIST_DIR}")
  target_sources(${target} PRIVATE "${native}/bridge.c")
  target_include_directories(${target} PRIVATE "${native}")
  set_target_properties(${target} PROPERTIES SUFFIX ".mjs")
  target_compile_options(${target} PRIVATE -sUSE_SDL=3)
  target_link_options(${target} PRIVATE
    -sUSE_SDL=3
    -sMODULARIZE=1
    -sEXPORT_ES6=1
    -sDYNAMIC_EXECUTION=0
    -sWASM_WORKERS=0
    -sENVIRONMENT=web
    -sEXIT_RUNTIME=0
    "-sEXPORTED_RUNTIME_METHODS=callMain,FS"
    -sFORCE_FILESYSTEM=1
    "-sINCOMING_MODULE_JS_API=noInitialRun,canvas,locateFile,monitorRunDependencies,onAbort"
    "-sEXPORTED_FUNCTIONS=_main,_ogm_emscripten_configure,_ogm_emscripten_pause,_ogm_emscripten_audio_backend,_ogm_emscripten_audio,_ogm_emscripten_resize,_ogm_emscripten_dispose,_ogm_sdl_key,_ogm_sdl_pad_button,_ogm_sdl_pad_axis"
  )
  set(wrap_symbols
    SDL_Init SDL_InitSubSystem SDL_RenderPresent SDL_GL_SwapWindow
    emscripten_sample_gamepad_data emscripten_get_num_gamepads emscripten_get_gamepad_status
    emscripten_set_gamepadconnected_callback_on_thread emscripten_set_gamepaddisconnected_callback_on_thread
    emscripten_get_device_pixel_ratio emscripten_set_resize_callback_on_thread
  )
  if(audio STREQUAL "openal")
    target_sources(${target} PRIVATE "${native}/openal.c")
    target_compile_definitions(${target} PRIVATE OGM_AUDIO_OPENAL)
    target_link_options(${target} PRIVATE -lopenal)
    list(APPEND wrap_symbols alcMakeContextCurrent alcDestroyContext alcCloseDevice)
  else()
    list(APPEND wrap_symbols SDL_OpenAudioDevice SDL_OpenAudioDeviceStream SDL_CloseAudioDevice SDL_DestroyAudioStream)
  endif()
  foreach(symbol IN LISTS wrap_symbols)
    target_link_options(${target} PRIVATE "-Wl,--wrap=${symbol}")
  endforeach()
endfunction()
