/** Where a thread is read, sent to and given its images. */
export function threadPaths(gameId: string, branchId?: string, taskJobId?: string) {
  const messages = `/games/${encodeURIComponent(gameId)}/conversation/messages`;
  const query = new URLSearchParams();
  if (branchId !== undefined) query.set('branch', branchId);
  if (taskJobId !== undefined) query.set('job', taskJobId);
  const suffix = query.size ? `?${query}` : '';
  return {
    history: (after: number) => {
      const params = new URLSearchParams(query);
      params.set('after', String(after));
      return `${messages}?${params}`;
    },
    send: `${messages}${suffix}`,
    change: (turnId: string) => `${messages}/${encodeURIComponent(turnId)}/change${suffix}`,
    upload: `/games/${encodeURIComponent(gameId)}/conversation/uploads${suffix}`,
  };
}
