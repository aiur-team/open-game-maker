/** Names and emails protected by the commit boundary, in account order. */
export function boundaryProfileTerms(profiles: readonly { name: string; email: string }[]): string[] {
  return [
    ...new Set(
      profiles.flatMap(({ name, email }) => {
        const trimmed = name.trim();
        return trimmed.toLocaleLowerCase() !== email.toLocaleLowerCase() && /\s/u.test(trimmed)
          ? [trimmed, email]
          : [email];
      }),
    ),
  ];
}
