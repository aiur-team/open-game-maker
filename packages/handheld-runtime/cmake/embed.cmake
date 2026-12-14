set(output "#include <stddef.h>\n\n")

foreach(name IN ITEMS prelude fingerprint audio)
    file(READ "${JS_DIR}/${name}.js" bytes HEX)
    string(REGEX REPLACE "(................................)" "\\1\n" bytes "${bytes}")
    string(REGEX REPLACE "([0-9a-f][0-9a-f])" "0x\\1," bytes "${bytes}")
    string(APPEND output "const unsigned char ogm_${name}_js[] = {\n${bytes}\n0\n};\n")
    string(APPEND output "const size_t ogm_${name}_js_len = sizeof(ogm_${name}_js) - 1;\n\n")
endforeach()

get_filename_component(output_dir "${OUTPUT}" DIRECTORY)
file(MAKE_DIRECTORY "${output_dir}")
file(WRITE "${OUTPUT}" "${output}")
