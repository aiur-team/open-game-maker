type Request = (route: string, parameters: Record<string, unknown>) => Promise<unknown>;

/** Every close the app makes drops work, and with no reason GitHub records it as completed (#3760). */
export async function closeAsNotPlanned(request: Request, repo: string, issue: number): Promise<void> {
  const [owner, name] = repo.split('/');
  await request('PATCH /repos/{owner}/{repo}/issues/{issue_number}', {
    owner,
    repo: name,
    issue_number: issue,
    state: 'closed',
    state_reason: 'not_planned',
  });
}
