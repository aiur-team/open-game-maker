type BoundaryProfile = {
  name: string;
  email: string;
  addedBy?: string | null;
  qaEmail?: string | null;
};

const QA_ROLE_LABEL = /^qa (?:admin|maker|player)$/iu;

// QA provenance on the allow-list includes the retired invite check's `<admin>:qa:<run>` marker.
export const isQaAddedBy = (addedBy: string) => addedBy === 'qa' || addedBy === 'qa-health' || addedBy.includes(':qa:');

/** Names and emails protected by the commit boundary, in account order. */
export function boundaryProfileTerms(profiles: readonly BoundaryProfile[]): string[] {
  return [
    ...new Set(
      profiles.flatMap(({ name, email, addedBy, qaEmail }) => {
        const trimmed = name.trim();
        const qaLabel = QA_ROLE_LABEL.test(trimmed) && (qaEmail != null || isQaAddedBy(addedBy ?? ''));
        return !qaLabel && trimmed.toLocaleLowerCase() !== email.toLocaleLowerCase() && /\s/u.test(trimmed)
          ? [trimmed, email]
          : [email];
      }),
    ),
  ];
}
