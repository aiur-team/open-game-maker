#!/bin/bash
# The final head on the newest main: builds of main and of the branch, the new tests on both, the box beside its boards,
# the pictures of every chat, the shared composer test, and all checks that need no browser.
. /home/user/wt/out/3791b/env.sh
$L/first.sh > $L/first.log 2>&1; cat $L/first.log
$L/copy.sh
$L/second.sh
$L/sheets.sh > $L/sheets.log 2>&1; cat $L/sheets.log
cat $L/checks-api.log $L/checks-web.log $L/checks-prefs.log
