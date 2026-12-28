// Fixture repositories must behave the same on every machine. A developer's or an agent host's Git settings can
// rewrite a fixture's GitHub-shaped remote (url.*.insteadOf) or sign its commits, so tests read none of them:
// neither the config files nor the settings passed through the environment.
for (const name of Object.keys(process.env)) {
  if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/.test(name)) delete process.env[name];
}
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';
