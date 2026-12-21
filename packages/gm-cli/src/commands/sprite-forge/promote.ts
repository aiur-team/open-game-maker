import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { creditForCard, rightsForCard } from '@ogm/asset-cards/lock-entry';
import { validateCard } from '@ogm/contracts';
import { buildIndex, resolve as resolveCard, rightsExceed } from '@ogm/asset-cards';
import { z } from 'zod';

import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';
import { cardTemplate, writeGeneratedAsset } from '../../generated-library.js';
import { intersectLockRights } from '../../rules.js';
import { containedFile, pixelSha256, readRecipe, sha256 } from '../../sprite-forge.js';

// Captured Blender recipes are preserved as evidence, never executed by gm.
const capturedRecord = z.object({
  round: z.string(),
  source_cards: z.array(z.string()).min(1),
  agent: z.object({ backend: z.string(), model: z.string() }),
  skills: z.array(z.string()),
  materials: z.array(z.string()),
  tools: z.object({ blender: z.string(), python: z.string(), rig: z.object({ sha256: z.string() }) }),
  rig_settings: z.object({
    yaw0: z.number(),
    sun_az: z.number(),
    sun_elev: z.number(),
    samples: z.number(),
    seed: z.number(),
    views: z.string(),
  }),
  outputs: z.record(z.string(), z.string()),
  creator_verdict: z
    .object({ decision_id: z.string().min(1), action_id: z.string().min(1), '3d_pipeline': z.literal('matches') })
    .optional(),
  review: z
    .object({
      decision_id: z.string().min(1),
      action_id: z.string().min(1),
      status: z.literal('approved'),
      verdict_quote: z.string().min(1),
    })
    .optional(),
});

export const command: GmCommand = {
  name: 'sprite-forge promote',
  summary: 'promote an approved, recorded sprite into a shared generated set',
  usage: '<round-directory>',
  flags: {},
  async run(ctx, args) {
    if (args.length !== 1) throw new UsageError('provide one round directory', 'gm help sprite-forge promote');
    const round = resolve(ctx.cwd, args[0]!);
    const recipe = await readRecipe(join(round, 'recipe.json'));
    if (recipe.archive && recipe.sheet)
      throw new UsageError('historical sheets can be replayed but not promoted', 'promote archived views only');
    if (!recipe.approved_by_creator || !recipe.verdict_quote)
      throw new UsageError('round has no creator approval', 'record the creator verdict in recipe.json');
    const [collection, template] = await Promise.all([
      cardTemplate(join(round, 'collection.card.json'), 'gm help sprite-forge promote'),
      cardTemplate(join(round, 'asset.card.json'), 'gm help sprite-forge promote'),
    ]);
    const collectionId = `t1:${recipe.set}@${recipe.version}`;
    const assetId = `t1:${recipe.set}/${recipe.slug}@${recipe.version}`;
    if (
      collection.card_type !== 'collection' ||
      collection.status === 'quarantined' ||
      collection.status === 'rejected' ||
      collection.id !== collectionId ||
      template.card_type !== 'asset' ||
      template.status === 'quarantined' ||
      template.status === 'rejected' ||
      template.id !== assetId ||
      template.collection !== collectionId ||
      template.kind !== 'sprite'
    )
      throw new UsageError('card IDs, collection or kind do not match the recipe', 'gm help sprite-forge promote');
    if (collection.collection_info?.pack_manifest)
      throw new UsageError('generated collection cannot point at a pack manifest', 'gm help sprite-forge promote');
    const root = requireAssetsRoot(ctx);
    // Rights and AI markers must reflect current cards even when an index cache is stale.
    const index = await buildIndex(root);
    const sourceIds = [...new Set([...recipe.derived_from, ...recipe.reference_card_ids])];
    const sourceRights = [];
    const sourceCredits = [];
    let sourceAi = false;
    for (const id of sourceIds) {
      const source = index.cards.find((item) => item.id === id && item.card_type === 'asset');
      if (!source || source.status === 'quarantined' || source.status === 'rejected')
        throw new UsageError(`unknown or unavailable source asset ${id}`, 'gm assets why <id>');
      const parent = source.collection ? index.collections[source.collection] : undefined;
      if (!parent || parent.status === 'quarantined' || parent.status === 'rejected')
        throw new UsageError(`source asset ${id} has no usable collection`, 'gm assets why <id>');
      const credit = await creditForCard(root, source, parent);
      if (!credit.credit)
        throw new UsageError(`${id} ${credit.detail ?? 'has no credit metadata'}`, 'gm assets why <id>');
      sourceCredits.push(credit.credit);
      sourceRights.push(rightsForCard(source, index.collections));
      sourceAi ||= source.generation?.method === 'ai';
      if ((template.license ?? collection.license) !== source.resolved.license)
        throw new UsageError(
          `output license does not match source ${id}`,
          'use the source license for the generated collection',
        );
    }
    const outputCard = resolveCard(template, { [collection.id]: collection });
    const outputRights = rightsForCard(outputCard, { [collection.id]: resolveCard(collection, {}) });
    const allowed = intersectLockRights(sourceRights);
    if (allowed.redistribution === 'none')
      throw new UsageError('source rights prohibit redistribution', 'gm assets why <source-id>');
    if (rightsExceed(outputRights, allowed))
      throw new UsageError(
        'output rights exceed source rights or omit source attribution',
        'restrict the generated card rights',
      );
    const outputCredit = await creditForCard(root, outputCard, resolveCard(collection, {}));
    if (
      !outputCredit.credit ||
      sourceCredits.some(
        (credit) =>
          credit.attribution !== 'none required' && !outputCredit.credit!.attribution.includes(credit.attribution),
      )
    )
      throw new UsageError(
        'output credit is missing source attribution or license metadata',
        'record source credits on the collection',
      );
    if (
      (sourceAi || template.generation?.method === 'ai' || collection.generation?.method === 'ai') &&
      !recipe.ai_generated
    )
      throw new UsageError('recipe cannot discard an AI-generated source marker', 'set ai_generated to true');
    const output = await containedFile(round, recipe.output);
    const historicalRecord = recipe.archive ? await containedFile(round, recipe.archive.record) : undefined;
    if (historicalRecord && (await sha256(historicalRecord)) !== recipe.archive!.record_sha256)
      throw new Error('historical provenance record hash does not match');
    const companions = await Promise.all(
      (recipe.archive?.files ?? []).map(async (file) => {
        const absolute = await containedFile(round, file.path);
        if ((await sha256(absolute)) !== file.sha256)
          throw new Error(`historical companion hash does not match: ${file.path}`);
        return { ...file, absolute, bytes: (await stat(absolute)).size };
      }),
    );
    if (historicalRecord && recipe.archive?.record_format === 'captured-blender') {
      let value: unknown;
      try {
        value = JSON.parse(await readFile(historicalRecord, 'utf8'));
      } catch {
        throw new UsageError('captured recipe is invalid JSON', 'provide the original recipe');
      }
      const parsed = capturedRecord.safeParse(value);
      if (!parsed.success)
        throw new UsageError('captured recipe is missing provenance', 'provide the original approved recipe');
      const record = parsed.data;
      const expectedSettings = {
        yaw0: record.rig_settings.yaw0,
        sun_az: record.rig_settings.sun_az,
        sun_elev: record.rig_settings.sun_elev,
        samples: record.rig_settings.samples,
      };
      const approval = record.review?.verdict_quote ?? (record.creator_verdict ? '3D matches' : undefined);
      const files = [{ path: recipe.output, sha256: recipe.output_sha256 }, ...companions];
      const sourceCollections = recipe.derived_from.map((id) => `${id.split('/')[0]}@${id.split('@').at(-1)}`);
      if (
        record.round !== recipe.archive.round ||
        record.rig_settings.seed !== recipe.seed ||
        record.rig_settings.views !== recipe.views ||
        record.agent.backend !== recipe.agent.backend ||
        record.agent.model !== recipe.agent.model ||
        recipe.agent.effort !== 'not recorded' ||
        record.tools.rig.sha256 !== recipe.rig_sha256 ||
        recipe.blender_version !== `Blender ${record.tools.blender}` ||
        JSON.stringify(Object.entries(recipe.parameters).sort()) !==
          JSON.stringify(Object.entries(expectedSettings).sort()) ||
        !record.source_cards.every((id) => sourceCollections.includes(id)) ||
        record.skills.length !== recipe.skills.length ||
        new Set(record.skills).size !== record.skills.length ||
        new Set(recipe.skills.map((skill) => skill.name)).size !== recipe.skills.length ||
        !recipe.skills.every((s) => s.version === 'not recorded' && record.skills.includes(s.name)) ||
        JSON.stringify(recipe.materials) !== JSON.stringify({ recorded: record.materials }) ||
        recipe.prompt !== null ||
        files.some((f) => record.outputs[f.path.replace(/^rebuild_/, 'finished_')] !== f.sha256) ||
        approval !== recipe.verdict_quote ||
        recipe.tools.length !== 3 ||
        !recipe.tools.some((t) => t.name === 'Blender' && t.version === record.tools.blender) ||
        !recipe.tools.some((t) => t.name === 'Python' && t.version === record.tools.python) ||
        !recipe.tools.some((t) => t.name === 'historical rig' && t.version === `sha256:${recipe.rig_sha256}`)
      )
        throw new UsageError(
          'captured recipe does not match provenance, approval or outputs',
          'provide the matching original recipe',
        );
    } else if (historicalRecord && recipe.archive) {
      let record: {
        schema?: unknown;
        round?: unknown;
        source_pack?: unknown;
        agent?: { backend?: unknown; model?: unknown; effort?: unknown };
        rig?: { script?: unknown; seed?: unknown; settings?: Record<string, unknown> };
        tools?: { blender?: unknown; python?: unknown };
        skills_loaded?: unknown;
        inputs_sha256?: Record<string, unknown>;
        outputs?: Record<string, unknown>;
      };
      try {
        const value: unknown = JSON.parse(await readFile(historicalRecord, 'utf8'));
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('expected an object');
        record = value as typeof record;
      } catch {
        throw new UsageError('historical provenance record is invalid JSON', 'provide the original round record');
      }
      const sourcesMatch =
        typeof record.source_pack === 'string' &&
        recipe.derived_from.some((id) => id.startsWith(`t1:${record.source_pack}/`));
      const modelMatch =
        typeof record.agent?.model === 'string' &&
        (recipe.agent.model === record.agent.model ||
          recipe.agent.model === `${record.agent.model} (exact variant not recorded)`);
      const outputsMatch =
        record.outputs?.[recipe.output] === recipe.output_sha256 &&
        companions.every((file) => record.outputs?.[file.path] === file.sha256);
      const rigMatches =
        typeof record.rig?.script === 'string' &&
        record.inputs_sha256?.[record.rig.script] === recipe.rig_sha256 &&
        record.rig.seed === recipe.seed;
      const blenderMatches =
        typeof record.tools?.blender === 'string' && recipe.blender_version === `Blender ${record.tools.blender}`;
      const settings = record.rig?.settings;
      const settingsEntries =
        settings && typeof settings === 'object' && !Array.isArray(settings)
          ? Object.entries(settings).filter(([key]) => key !== 'scene')
          : [];
      const settingsMatch =
        !!settings &&
        settingsEntries.length === Object.keys(recipe.parameters).length &&
        settingsEntries.every(
          ([key, value]) => (recipe.parameters as Record<string, number | undefined>)[key] === value,
        );
      const recordedSkills: unknown[] = Array.isArray(record.skills_loaded) ? record.skills_loaded : [];
      const skillsMatch =
        Array.isArray(record.skills_loaded) &&
        recordedSkills.length === recipe.skills.length &&
        new Set(recordedSkills).size === recordedSkills.length &&
        recipe.skills.every((skill) => skill.version === 'not recorded' && recordedSkills.includes(skill.name));
      const expectedTools: Record<string, unknown> = {
        Blender: record.tools?.blender,
        ...(typeof record.tools?.python === 'string' ? { Python: record.tools.python } : {}),
        'historical rig': `sha256:${recipe.rig_sha256}`,
      };
      const toolsMatch =
        recipe.tools.length === Object.keys(expectedTools).length &&
        new Set(recipe.tools.map((tool) => tool.name)).size === recipe.tools.length &&
        recipe.tools.every((tool) => expectedTools[tool.name] === tool.version);
      if (
        record.schema !== 'provisional-local-recipe' ||
        record.round !== recipe.archive.round ||
        !sourcesMatch ||
        record.agent?.backend !== recipe.agent.backend ||
        !modelMatch ||
        recipe.agent.effort !== (record.agent?.effort ?? 'not recorded') ||
        !rigMatches ||
        !blenderMatches ||
        !settingsMatch ||
        !skillsMatch ||
        !toolsMatch ||
        !outputsMatch
      )
        throw new UsageError(
          'historical record does not match the recipe, source, rig or outputs',
          'provide the matching original round record',
        );
    }
    const input = recipe.input ? await containedFile(round, recipe.input) : undefined;
    if (input && (await sha256(input)) !== recipe.input_sha256) throw new Error('recipe input hash does not match');
    const hash = await sha256(output);
    if (hash !== recipe.output_sha256) throw new Error('sprite output hash does not match the recipe');
    if ((await pixelSha256(output)) !== recipe.pixel_sha256)
      throw new Error('sprite pixel hash does not match the recipe');
    const bytes = (await stat(output)).size;
    const filePath = `${recipe.slug}/${recipe.output}`;
    const generated = {
      made_by: 'ogm' as const,
      method: '3d-render' as const,
      derived_from: sourceIds,
      agent: recipe.agent,
      skills: recipe.skills,
      tools: recipe.tools,
      recipe: {
        path: `${recipe.slug}/recipe.json`,
        seed: recipe.seed,
        parameters: {
          ...recipe.parameters,
          ...(recipe.archive
            ? { archival: true, gm_rerun_supported: false, created_at_basis: recipe.archive.created_at_basis }
            : {}),
        },
      },
      scores: recipe.scores,
      ticket: recipe.ticket,
      created_at: recipe.created_at,
      approved_by_creator: true,
      verdict_quote: recipe.verdict_quote,
    };
    const baseCard = { ...template };
    delete baseCard.generation;
    delete baseCard.previews;
    const card = {
      ...baseCard,
      previews: {},
      source: {
        files: [
          { path: filePath, sha256: `sha256:${hash}`, bytes, format: 'png', role: 'primary' },
          ...companions.map((file) => ({
            path: `${recipe.slug}/${file.path}`,
            sha256: `sha256:${file.sha256}`,
            bytes: file.bytes,
            format: 'png',
            role: 'companion',
          })),
        ],
        content_hash: `sha256:${hash}`,
      },
      generated,
      ...(recipe.archive
        ? {
            sprite: {
              ...template.sprite,
              facings: Object.fromEntries(
                [recipe.output, ...companions.map((file) => file.path)].map((name) => [
                  name.at(-5),
                  `${recipe.slug}/${name}`,
                ]),
              ),
            },
          }
        : {}),
      ...(recipe.ai_generated ? { generation: { method: 'ai' as const, tool: recipe.agent.backend } } : {}),
    };
    const parsed = validateCard(card);
    if (!parsed.ok)
      throw new UsageError(`invalid promoted card: ${parsed.errors.join('; ')}`, 'gm help sprite-forge promote');
    const collectionText = `${JSON.stringify(collection, null, 2)}\n`;
    const cardText = `${JSON.stringify(parsed.card, null, 2)}\n`;
    await writeGeneratedAsset({
      root,
      set: recipe.set,
      version: recipe.version,
      slug: recipe.slug,
      collectionText,
      cardText,
      copies: [
        { from: output, to: recipe.output, sha256: hash, changed: 'sprite changed during promotion' },
        ...companions.map((file) => ({
          from: file.absolute,
          to: file.path,
          sha256: file.sha256,
          changed: 'historical companion changed during promotion',
        })),
        ...(historicalRecord && recipe.archive
          ? [
              {
                from: historicalRecord,
                to: recipe.archive.record,
                sha256: recipe.archive.record_sha256,
                changed: 'historical provenance record changed during promotion',
              },
            ]
          : []),
        ...(input && recipe.input
          ? [
              {
                from: input,
                to: recipe.input,
                sha256: recipe.input_sha256!,
                changed: 'recipe input changed during promotion',
              },
            ]
          : []),
      ],
      texts: [
        { to: 'recipe.json', text: `${JSON.stringify(recipe, null, 2)}\n` },
        { to: 'collection.card.json', text: collectionText },
        { to: 'asset.card.json', text: cardText },
      ],
    });
    if (ctx.json) printJson(ctx, { id: assetId });
    else ctx.out(assetId);
    return EXIT.ok;
  },
};
