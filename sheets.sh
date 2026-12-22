#!/bin/bash
# The pictures of the pull request, from the runs before and after and from the approved boards.
. /home/user/wt/out/3791b/env.sh
cd $L; export TIGHT=1; b=before; a=after; g=boards; s="node scratch/sheet.mjs"
$s pr/phone.png 844 4 "Before=$b/editor-390x844-several.png" "Now=$a/editor-390x844-several.png" "Now, one line=$a/editor-390x844-one.png" "Now, 30 lines=$a/editor-390x844-long.png"
$s pr/sideways.png 390 2 "Before=$b/editor-844x390-several.png" "Now=$a/editor-844x390-several.png"
$s pr/computer.png 620 2 "Before=$b/editor-1440x900-several.png" "Now=$a/editor-1440x900-several.png"
$s pr/chats-phone.png 700 7 "Beside the game=$a/play-390x844-several.png" "A task=$a/dock-390x844-several.png" "Task over Activity=$a/activity-390x844-several.png" "New Game=$a/talk-390x844-several.png" "New Game, logo=$a/logo-390x844-several.png" "Executor=$a/executor-390x844-several.png" "Executor with assets=$a/assets-390x844-several.png"
$s pr/chats-computer.png 440 3 "Beside the game=$a/play-1440x900-several.png" "A task=$a/dock-1440x900-several.png" "Task over Activity=$a/activity-1440x900-several.png" "New Game=$a/talk-1440x900-several.png" "New Game, logo=$a/logo-1440x900-several.png" "Executor with assets=$a/assets-1440x900-several.png"
$s pr/chats-sideways.png 300 3 "Beside the game=$a/play-844x390-several.png" "A task=$a/dock-844x390-several.png" "Task over Activity=$a/activity-844x390-several.png" "New Game=$a/talk-844x390-several.png" "New Game, logo=$a/logo-844x390-several.png" "Executor with assets=$a/assets-844x390-several.png"
$s pr/light.png 700 5 "Light, Executor=$a/executor-light-390x844-several.png" "Light, New Game=$a/talk-light-390x844-several.png" "Prism, a task=$a/dock-prism-390x844-several.png" "Largest text=$a/editor-text-2-390x844-several.png" "Attachments=$a/editor-chips-390x844-several.png"
$s pr/board-phone.png 844 4 "Approved chat board, dictating=$g/board-phone-several.png" "App, several lines=$a/editor-390x844-several.png" "Approved editor board, dictating=$g/board-editor-phone-several.png" "App, several lines=$a/bar-390x844-several.png"
$s pr/board-computer.png 620 2 "Approved editor board, dictating=$g/board-editor-computer-several.png" "App, several lines=$a/bar-1440x900-several.png"
$s pr/board-sideways.png 390 2 "Approved editor board, dictating=$g/board-editor-side-several.png" "App, several lines=$a/bar-844x390-several.png"
$s pr/low.png 200 2 "Before=$b/editor-844x200-several.png" "Now=$a/editor-844x200-several.png"
$s pr/logo.png 508 2 "Before=$b/logo-390x508-several.png" "Now=$a/logo-390x508-several.png"
node scratch/panels.mjs pr/box-states.png 300 across "Empty=idle" "Typed=text" "With files=chips" "Dictating=dictate" "Muted=muted" "Live call=live"
node scratch/panels.mjs pr/box-editor.png 240 down "Phone, 390x844=editor-390x844" "Phone on its side, 844x390=editor-844x390" "Computer, 1440x900=editor-1440x900"
ls -la pr | awk '{print $5,$9}'
