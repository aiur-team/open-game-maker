---
title: Steam Deck
summary: Install the Open Game Maker shortcut and set up its controls.
section: Start here
order: 4
---

## Install

In Desktop Mode, open a published game in the browser. In the game menu, choose **More → Download → Steam Deck**.
Open the installer and choose **Trust and Execute** if asked. In Gaming Mode, find **Open Game Maker** under
**Non-Steam**. The Chrome shortcut needs internet access.

## Controls

Open the shortcut's controller settings and select its current layout. Choose **Community Layouts → Open Game Maker → Apply Layout**. Keep the installed shortcut name.

Move the pointer with the right trackpad. In chat, point at **Dictate**, hold **L4**, and release to stop. **R4** opens the host game menu.

If unavailable, choose **Gamepad with Mouse Trackpad** under **Templates**. In **Edit Layout**, enable back grips. Assign **L4** to
**Mouse → Left Mouse Click** and **R4** to **Gamepad → Menu (Start)** as **Regular Press**. Save the layout.

## Remove

In Desktop Mode, open Konsole and run `bash "${XDG_DATA_HOME:-$HOME/.local/share}/ogm/deck/uninstall.sh"`. This removes the shortcut and restores the controller override. Chrome remains available.
