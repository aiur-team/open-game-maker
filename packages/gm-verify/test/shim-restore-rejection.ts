/** Turn an expected unsupported-format refusal into the conformance driver's boolean result. */
export async function attemptShimRestore(restore: () => Promise<unknown>): Promise<boolean> {
  try {
    await restore();
    return true;
  } catch (error) {
    if (
      !(error instanceof Error) ||
      (!error.message.includes('Save restore was not confirmed') &&
        !error.message.includes('save version is not supported'))
    )
      throw error;
    return false;
  }
}
