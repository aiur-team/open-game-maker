function allStepsComplete(lines: string[]): boolean {
  if (lines.length === 1 && lines[0].trim() === 'None') return true;
  return lines.length > 0 && lines.every((line) => /^ {0,3}[-*+][ \t]+\[[xX]\][ \t]+\S/.test(line));
}

export function pendingHostSteps(body: string | null): boolean {
  let steps: string[] | undefined;
  let fence: string | undefined;
  let comment = false;
  for (const line of (body ?? '').split(/\r?\n/)) {
    if (!fence && (comment || /^ {0,3}<!--/.test(line))) {
      comment = !line.includes('-->');
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker?.[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && (marker[1].startsWith('~') || !marker[2].includes('`'))) {
      fence = marker[1];
      steps?.push(line);
      continue;
    }
    if (/^ {0,3}#{1,2}(?:[ \t]|$)/.test(line)) {
      if (steps && !allStepsComplete(steps)) return true;
      steps = /^ {0,3}##[ \t]+Host steps(?:[ \t]+#+)?[ \t]*$/i.test(line) ? [] : undefined;
    } else if (steps && line.trim()) {
      steps.push(line);
    }
  }
  return steps !== undefined && !allStepsComplete(steps);
}
