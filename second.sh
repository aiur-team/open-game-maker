#!/bin/bash
# The server's checks, the app's types, lint and unit tests, and the tests that read the preference lists.
for kind in api web prefs; do
  /home/user/wt/out/3791b/checks.sh $kind > /home/user/wt/out/3791b/checks-$kind.log 2>&1
done
