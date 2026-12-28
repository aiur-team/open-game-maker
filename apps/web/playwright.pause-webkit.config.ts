import { defineConfig, devices } from '@playwright/test';
import config from './playwright.config';

export default defineConfig(config, {
  projects: [
    {
      name: 'desktop',
      testMatch: '**/app-switch-pause.spec.ts',
      grep: /switching apps mid-game|a game requests the host pause/,
      use: { ...devices['Desktop Safari'], browserName: 'webkit', launchOptions: { args: [] } },
    },
    {
      name: 'desktop-keys',
      testMatch: '**/play-keyboard.spec.ts',
      use: { ...devices['Desktop Safari'], browserName: 'webkit', launchOptions: { args: [] } },
    },
    {
      name: 'phone',
      testMatch: '**/live-preview.spec.ts',
      grep: /phone players can tap Menu in a live review build/,
      use: { ...devices['iPhone 13'], browserName: 'webkit', launchOptions: { args: [] } },
    },
    {
      name: 'phone-chat',
      testMatch: ['**/app-switch-chat.spec.ts', '**/bug-report-chat-menu.spec.ts', '**/menu-rim.spec.ts'],
      use: { ...devices['iPhone 13'], browserName: 'webkit', launchOptions: { args: [] } },
    },
  ],
});
