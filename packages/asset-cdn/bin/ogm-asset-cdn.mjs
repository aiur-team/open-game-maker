#!/usr/bin/env node

import { runAssetCdnCli } from '../dist/cli.js';

process.exitCode = await runAssetCdnCli(process.argv.slice(2));
