import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { cardById, loadCatalog, loadIndex, packOf } from '@ogm/asset-cards';
import {
  assetDecisionResolver,
  changedSelectionDecisions,
  serializeAssetAllowlist,
  serializeAssetDecisions,
  serializeAssetPackRules,
  updateAssetAllowlist,
  updateAssetDecisions,
  updateAssetPackRules,
} from '@ogm/contracts';

import {
  allowlistPath,
  readAllowlist,
  readAssetDecisions,
  readDecisionSelection,
  readPackRules,
  readSelection,
  withAllowlistLock,
  writeSelection,
} from '../../assets-allowlist.js';
import { EXIT, UsageError, type GmCommand } from '../../command.js';
import { printJson, requireAssetsRoot } from '../../context.js';

export const command: GmCommand = {
  name: 'assets allow',
  summary: 'manage the current game’s asset allowlist',
  usage: '<id...> [--remove] [--added-by <name>] [--note <text>] | --list | --decision <id>',
  flags: {
    list: { type: 'boolean', help: 'show the allowlist' },
    decision: { type: 'string', help: 'show the effective decision and provenance for an asset' },
    remove: { type: 'boolean', help: 'remove asset ids' },
    'added-by': { type: 'string', default: 'agent', help: 'who selected the assets' },
    note: { type: 'string', help: 'optional note about the selection' },
  },
  async run(ctx, args, flags) {
    const file = allowlistPath(ctx.cwd);
    if (flags.decision !== undefined) {
      const id = typeof flags.decision === 'string' ? flags.decision.trim() : '';
      if (
        !id ||
        id.length > 500 ||
        args.length ||
        flags.list === true ||
        flags.remove === true ||
        flags.note !== undefined
      )
        throw new UsageError(
          '--decision needs one asset id and cannot be combined with changes',
          'gm assets allow --decision <id>',
        );
      const { list, rules, decisions } = readDecisionSelection(file);
      const decision = assetDecisionResolver(list, rules, decisions)(id, packOf(id));
      if (ctx.json) printJson(ctx, decision);
      else ctx.out(`${decision.id}  ${decision.state}${decision.note ? `  ${decision.note}` : ''}`);
      return EXIT.ok;
    }
    if (flags.list === true) {
      if (args.length || flags.remove === true || flags.note !== undefined) {
        throw new UsageError('--list cannot be combined with changes', 'gm assets allow --list');
      }
      const { list, rules } = readSelection(file);
      for (const entry of list.assets) {
        if (ctx.json) printJson(ctx, entry);
        else ctx.out(`${entry.id}  ${entry.addedBy}${entry.note ? `  ${entry.note}` : ''}`);
      }
      for (const entry of rules.packs) {
        if (ctx.json) printJson(ctx, { ...entry, kind: 'pack' });
        else ctx.out(`pack:${entry.id}  ${entry.addedBy}${entry.note ? `  ${entry.note}` : ''}`);
      }
      for (const id of rules.excluded) {
        if (ctx.json) printJson(ctx, { id, kind: 'excluded' });
        else ctx.out(`excluded:${id}`);
      }
      return EXIT.ok;
    }
    if (!args.length) throw new UsageError('no asset ids given', 'gm assets allow <id...>');
    const addedBy = typeof flags['added-by'] === 'string' ? flags['added-by'].trim() : '';
    const note = typeof flags.note === 'string' ? flags.note.trim() : undefined;
    if (!addedBy || note === '') throw new UsageError('empty attribution or note', 'gm assets allow <id...>');
    if (flags.remove === true && note !== undefined) {
      throw new UsageError('--note cannot be used with --remove', 'gm assets allow --remove <id...>');
    }
    if (flags.remove !== true) {
      const root = requireAssetsRoot(ctx);
      const index = await loadIndex(root);
      const catalog = existsSync(join(root, 'catalog.json')) ? await loadCatalog(root, index) : undefined;
      for (const id of args) {
        const asset = catalog?.assets.find((item) => item.id === id && item.cardType !== 'collection');
        const card = asset ? undefined : cardById(root, index, id);
        const collection = card?.collection ? index.collections[card.collection] : undefined;
        if (
          !asset &&
          (!card ||
            card.card_type !== 'asset' ||
            card.status === 'quarantined' ||
            card.status === 'rejected' ||
            collection?.status === 'quarantined' ||
            collection?.status === 'rejected')
        ) {
          throw new UsageError(`unknown asset id ${id}`, 'gm assets search <words>');
        }
      }
    }
    withAllowlistLock(file, () => {
      const current = readAllowlist(allowlistPath(ctx.cwd));
      const rules = readPackRules(file);
      const decisions = readAssetDecisions(file);
      const packs = new Set(rules.packs.map(({ id }) => id));
      const inherited = args.filter((id) => packs.has(packOf(id) ?? ''));
      const next = updateAssetAllowlist(
        current,
        flags.remove === true ? [] : args.map((id) => ({ id, addedBy, ...(note ? { note } : {}) })),
        flags.remove === true ? args : [],
      );
      const nextRules = updateAssetPackRules(
        rules,
        flags.remove === true ? { exclusions: inherited } : { restore: args },
      );
      const at = new Date().toISOString();
      const updates = args.map((id) => ({
        id,
        state: flags.remove === true ? ('not-yet' as const) : ('allowed' as const),
        at,
        decidedBy: addedBy,
        ...(note ? { note } : {}),
      }));
      const nextDecisions = updateAssetDecisions(
        decisions,
        changedSelectionDecisions(current, next, rules, nextRules, updates),
      );
      if (
        serializeAssetAllowlist(current) === serializeAssetAllowlist(next) &&
        serializeAssetPackRules(rules) === serializeAssetPackRules(nextRules) &&
        serializeAssetDecisions(decisions) === serializeAssetDecisions(nextDecisions)
      )
        return;
      writeSelection(file, next, nextRules, nextDecisions);
    });
    return EXIT.ok;
  },
};
