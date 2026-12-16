// KafkaJS 2.2.4 schedules a negative timer when the pending queue is empty.
// Fail closed on upstream source changes rather than silently patching another version.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const packagePath = fileURLToPath(new URL('../node_modules/kafkajs/package.json', import.meta.url));
const queuePath = fileURLToPath(new URL('../node_modules/kafkajs/src/network/requestQueue/index.js', import.meta.url));
// Match a single line so checkout line endings do not affect npm install.
const original = '    if (!this.throttleCheckTimeoutId) {';
const fixed = '    if (!this.throttleCheckTimeoutId && this.pending.length > 0) {';
const version = JSON.parse(readFileSync(packagePath, 'utf8')).version;
if (version !== '2.2.4') throw new Error(`unsupported-kafkajs-patch-version: ${version}`);
const contents = readFileSync(queuePath, 'utf8');
if (contents.includes(fixed)) process.exit(0);
if (contents.split(original).length !== 2) throw new Error('unexpected-kafkajs-queue-source');
writeFileSync(queuePath, contents.replace(original, fixed));
