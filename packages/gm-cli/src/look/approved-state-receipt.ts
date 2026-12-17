import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { sha256 } from './scope.js';

export const commitSha = z.string().regex(/^[a-f0-9]{40}$/u);
export const approvedStateReceipt = z.object({
  screen: z.string().min(1),
  decision: z.string().min(1),
  approvedHead: commitSha,
  approvedStill: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
  approvalSource: z.string().min(1),
  elements: z.array(z.string().min(1)).min(1),
  candidateHead: commitSha,
  pngSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  passed: z.boolean(),
});

export async function writeApprovedStateReceipt(
  sheet: string,
  approval: Omit<z.infer<typeof approvedStateReceipt>, 'pngSha256'>,
) {
  const receipt = approvedStateReceipt.parse({ ...approval, pngSha256: sha256(await readFile(sheet)) });
  await writeFile(`${sheet}.json`, `${JSON.stringify(receipt, null, 2)}\n`);
}
