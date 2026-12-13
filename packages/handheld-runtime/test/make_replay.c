/* Native test helper for staging the decimal OGMR fixtures without Node. */
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>

static int write_u32(FILE *file, uint32_t value) {
    const unsigned char bytes[] = {
        (unsigned char)value, (unsigned char)(value >> 8),
        (unsigned char)(value >> 16), (unsigned char)(value >> 24),
    };
    return fwrite(bytes, 1, sizeof(bytes), file) == sizeof(bytes);
}

int main(int argc, char **argv) {
    if (argc != 3) return 1;
    FILE *input = fopen(argv[1], "r");
    if (input == NULL) return 1;
    FILE *output = fopen(argv[2], "wb");
    if (output == NULL) {
        fclose(input);
        return 1;
    }

    const unsigned char header[] = {'O', 'G', 'M', 'R', 1, 0, 0, 0};
    int ok = fwrite(header, 1, sizeof(header), output) == sizeof(header);
    char line[96];
    while (ok && fgets(line, sizeof(line), input) != NULL) {
        if (line[0] == '#' || line[0] == '\n') continue;
        uint32_t tick, mask;
        ok = sscanf(line, "%" SCNu32 " %" SCNu32, &tick, &mask) == 2 &&
             write_u32(output, tick) && write_u32(output, mask);
    }
    ok = ok && !ferror(input);
    fclose(input);
    if (fclose(output) != 0) ok = 0;
    return ok ? 0 : 1;
}
