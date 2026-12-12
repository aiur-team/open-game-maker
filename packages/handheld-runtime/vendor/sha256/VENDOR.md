# Brad Conte's SHA-256

Source: https://github.com/B-Con/crypto-algorithms

Commit: `cfbde48414baacf51fc7c74f275190881f037d32`

Only `sha256.c` and `sha256.h` are vendored. The public-domain notice is in
`../../LICENSES/sha256.txt`.

Local change: cast the first byte of each message word to an unsigned word before shifting.
