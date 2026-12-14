#!/usr/bin/env node
import { Buffer } from 'node:buffer';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { plannerRelay } from './relay.mjs';

const [ticket, slug, mode] = process.argv.slice(2);
const relay = plannerRelay(ticket, slug);
if (!process.env.TMPDIR) throw new Error('TMPDIR is required for private context');
const privateDir = mkdtempSync(join(process.env.TMPDIR, 'ogm-new-game-'));
try {
  const logoPath = join(privateDir, 'game-logo.png');
  let destination = join(privateDir, 'context.json');
  if (mode === '--logo') {
    const logo = await relay('game-logo');
    if (!logo?.data)
      throw new Error(logo?.status === 'pending' ? 'Selected game logo is still generating' : 'Selected game logo is unavailable');
    writeFileSync(logoPath, Buffer.from(logo.data, 'base64'), { mode: 0o600 });
    destination = logoPath;
  } else {
    const context = await relay('new-game-context');
    for (const [index, item] of context.attachments.entries()) {
      const attachment = await relay('new-game-attachment', { attachment: item.id });
      const path = join(privateDir, `attachment-${index}`);
      writeFileSync(path, Buffer.from(attachment.data, 'base64'), { mode: 0o600 });
      item.localPath = path;
    }
    if (context.logo) {
      const { data } = await relay('new-game-attachment', { attachment: context.logo.id });
      writeFileSync(logoPath, Buffer.from(data, 'base64'), { mode: 0o600 });
      context.logo.localPath = logoPath;
    }
    writeFileSync(destination, JSON.stringify(context), { mode: 0o600 });
  }
  process.stdout.write(`${destination}\n`);
} catch (error) {
  rmSync(privateDir, { recursive: true, force: true });
  throw error;
}
