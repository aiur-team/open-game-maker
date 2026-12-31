import type { EnvName } from './names.js';

// The voice host's names (names.ts spreads them in place, keeping .env.example order).
export const OGM_VOICE_ENV_NAMES: readonly EnvName[] = [
  {
    name: 'OGM_VOICE_INTERNAL_PORT',
    unit: 'voice-host',
    kind: 'port',
    doc: 'loopback port of the voice host internal HTTP',
  },
  { name: 'OGM_VOICE_PROVIDER', unit: 'voice-host', kind: 'string', doc: 'fake, elevenlabs_agents or openai_realtime' },
  {
    name: 'ELEVENLABS_API_KEY',
    unit: 'voice-host',
    kind: 'secret',
    doc: 'ElevenLabs API key for narration, and for the voice button when it is the provider',
  },
  {
    name: 'OPENAI_API_KEY',
    unit: 'voice-host',
    kind: 'secret',
    doc: 'OpenAI API key for dictation and live talk when OGM_VOICE_PROVIDER=openai_realtime',
  },
  {
    name: 'ELEVENLABS_AGENT_ID',
    unit: 'voice-host',
    kind: 'string',
    doc: 'ElevenLabs hosted conversational-agent id',
  },
  {
    name: 'OGM_VOICE_CLEANUP_ROOT',
    unit: 'voice-host',
    kind: 'path',
    doc: 'durable provider-conversation cleanup queue',
  },
  {
    name: 'OGM_VOICE_LLM',
    unit: 'voice-host',
    kind: 'string',
    doc: 'model the voice provider uses (not needed for fake)',
  },
  {
    name: 'OGM_VOICE_MAX_SESSIONS',
    unit: 'voice-host',
    kind: 'int',
    doc: 'concurrent voice conversations (default 2)',
  },
  {
    name: 'OGM_VOICE_RENDER_DIR',
    unit: 'voice-host',
    kind: 'path',
    doc: 'temporary WAV render directory (default system temp/ogm-voice-renders)',
  },
  {
    name: 'OGM_VOICE_NARRATION_ENABLED',
    unit: 'voice-host',
    kind: 'bool',
    doc: 'allow batch narration renders (default false; a provider key alone never renders)',
  },
  { name: 'OGM_VOICE_WS_URL', unit: 'api', kind: 'string', doc: 'wss://<tailnet-host>:8443/ws/voice' },
];
