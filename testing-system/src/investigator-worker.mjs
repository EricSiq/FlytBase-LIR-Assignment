import { readFileSync } from 'node:fs';

// Separate-process investigator worker: receives only blinded stdin JSON with stripped env.
const raw = readFileSync(0, 'utf8');
const input = JSON.parse(raw);

const hasSecretEnv = Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API || process.env.GROQ_API_KEY);
const result = {
  receivedKeys: Object.keys(input ?? {}),
  hasSecretEnv,
  verdict: input?.observation ? 'INCONCLUSIVE' : 'BLOCKED',
  uncertainty: input?.observation ? ['worker-offline-no-oracle-truth'] : ['missing-observation'],
};

process.stdout.write(JSON.stringify(result));
