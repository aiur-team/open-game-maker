import { defineConfig } from '@playwright/test';
import config from './playwright.config';

// For ops/bin/ogm-delivery-dry-run (#3308). Its spec starts its own stack, so no shared web servers.
export default defineConfig({ ...config, webServer: undefined });
