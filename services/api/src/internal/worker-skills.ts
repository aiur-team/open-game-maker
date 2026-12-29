import { loadEnv } from '@ogm/config';
import { skillPack, type SkillPack } from '@ogm/game-repo-template';

const ENV = { OGM_SHARED_DIR: { kind: 'path', required: false } } as const;

/**
 * The skills in-app agents get: core's, then the instance's. Whatever is wrong with the instance's must not stop the
 * app, so its agents then get core's alone and the log says why.
 */
export function readWorkerSkills(shared: string | undefined, log = (line: string) => console.error(line)): SkillPack {
  if (!shared) return skillPack();
  try {
    return skillPack(undefined, shared);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    log(JSON.stringify({ event: 'instance_skills_left_out', error: reason }));
    return skillPack();
  }
}

let pack: SkillPack | undefined;
/** Read once: the job intake and the archive that workers download have to be the same skills. */
export const workerSkillPack = (): SkillPack => (pack ??= readWorkerSkills(loadEnv('api', ENV).OGM_SHARED_DIR));
