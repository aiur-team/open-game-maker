/** A coming-soon card keeps the editor's own gallery build, which the public card media leaves out. */
export function editorGallery(media: { uiLibrary?: string; uiLibraryBuildId?: string } | undefined) {
  return media?.uiLibrary && media.uiLibraryBuildId
    ? { uiLibrary: media.uiLibrary, uiLibraryBuildId: media.uiLibraryBuildId }
    : {};
}
