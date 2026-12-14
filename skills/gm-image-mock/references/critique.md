# Critique a mock before it is shown

Look at every image yourself, or ask a vision model (`request-mock.py --kind look`). A mock that fails any check below
is regenerated or dropped; it never reaches the creator with a caveat.

## Four quick tests

1. **Value (grayscale).** Desaturate the image (`gm py -- -c "from PIL import Image,ImageOps;
   ImageOps.grayscale(Image.open('a.png')).save('a-gray.png')"`). The player, enemies, hazards and the HUD's key
   numbers must still separate from the ground. If they merge, colour was doing all the work and colour-blind players
   lose it too.
2. **Silhouette.** At play size, can you tell each character class, the hero from enemies, and pickups from props by
   outline alone? Two silhouettes that read alike get changed (Blizzard revised Moira when hers read like Zarya's).
3. **Three distances.** Thumbnail (the 16:9 tile at about 200 px wide, or the review card): is it obvious what game
   this is? Display size (390x844): does the HUD read and does the focal action stand out? Zoomed: are edges, pixel
   density and outlines on-kit? An image that only works zoomed in is not game art.
4. **Kit match.** Put the mock beside its pack refs (`gm assets sheet` or a side-by-side). Same camera angle, pixel
   density, outline, shade-band count, light direction and palette? An image prettier than the kit can draw fails.

## Drift signals across a round

Character height, head ratio or costume changes between options; outline colour or width changes between neighbours;
highlights that imply different light directions; a palette that grows muddy near-duplicates; texture noise that
increases on later generations; a camera angle that shifts across an isometric set; shadows and ground contact that
move; UI icons that mix filled, outlined, bevelled and painterly treatments. Drift means: return to the approved
image or the baseline card and make a constrained edit.

## Feedback ledger and preferences

Read every rule in `design/feedback.json` against the image and run `gm options check` on the round. Ask the same in
the look prompt, one question per rule.

## A look prompt that finds real problems

```text
Image 1 is a generated mock of a phone game screen. Images 2-3 are the game's real pack assets.
1. Is the camera the same as Image 3's (angle, projection, height)? Name any difference.
2. Does every character, tile and prop match Images 2-3 in pixel density, outline and shading? Name the worst mismatch.
3. In grayscale, do the player, enemies and hazards separate from the ground?
4. Read every HUD text aloud. Is any text misspelled, under 16 px at 390 px wide, or touching the screen edge?
5. Are there extra limbs, merged objects, text outside the game UI, or a watermark?
6. <one question per feedback-ledger rule>
```

The script appends the verdict instruction. `gm look check --changed --phase mock` fails the PR on any `fail` or a
still without a look.
