export type ReleaseTagInput = { version: string; slug: string; sourceSha: string };

export function releaseTag(input: ReleaseTagInput) {
  return { gitTag: `${input.slug}/v${input.version}`, sourceSha: input.sourceSha };
}

// A release tag is the game's folder name plus the version: `<slug>/v<version>`. Rows written before slugs existed keep
// their game id, which is still a valid ref segment.
export function releaseSlug(game: { slug: string | null; id: string }): string {
  return game.slug ?? game.id;
}
