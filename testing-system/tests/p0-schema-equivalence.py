"""Differential JSON-domain checks; requires Python jsonschema (Draft 2020-12)."""
import copy
import json
import subprocess
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
schema = json.loads((ROOT / 'shared-contracts/schemas/telemetry-envelope.v2.schema.json').read_text(encoding='utf-8'))
tools = json.loads((ROOT / 'testing-system/contracts/tools.v1.json').read_text(encoding='utf-8'))
Draft202012Validator.check_schema(schema)
base = dict(schemaVersion=2, deviceId='drone-1', producerId='p-1', sourceType='synthetic', clockDomain='utc-wall', sourceTimestampUtcMs=1000, relativeTimeMs=None, observedAtUtcMs=1100, clockUncertaintyMs=None, monotonicDurationMs=None, sequence=None, sequenceScope='unknown', position={'lat': 0, 'lon': 0}, extensions={})
cases = [('valid', base)]
for key in base:
    x = copy.deepcopy(base)
    del x[key]
    cases.append(('missing ' + key, x))
    for value in [None, True, -1, 0, 1.5, 9007199254740992, '', 'x\n', [], {}, '😀' * 257]:
        x = copy.deepcopy(base)
        x[key] = value
        cases.append((key + ' ' + repr(value)[:30], x))
for name, updates in [
    ('relative valid', {'clockDomain': 'relative-replay', 'relativeTimeMs': 1, 'sourceTimestampUtcMs': None}),
    ('relative missing', {'clockDomain': 'relative-replay'}),
    ('unknown', {'clockDomain': 'unknown', 'sourceTimestampUtcMs': None}),
    ('extra', {'extra': 1}), ('path id', {'deviceId': '..'}), ('dot id', {'deviceId': '.'}),
    ('position extra', {'position': {'lat': 0, 'lon': 0, 'z': 1}}),
    ('position missing', {'position': {'lat': 0}}),
    ('unicode extension', {'extensions': {'😀' * 64: '😀' * 256}}),
    ('too long key', {'extensions': {'😀' * 65: 1}}),
    ('unsafe key', {'extensions': {'__proto__': 1}}),
    ('too many extensions', {'extensions': {str(i): i for i in range(65)}}),
]:
    cases.append((name, {**base, **updates}))

tool_bases = {
    'list_requirements': {'scenarioId': 's'}, 'start_isolated_scenario': {'scenarioId': 's'},
    'observe_participant': {'runId': 'r', 'participantId': 'p'},
    'read_redacted_window': {'runId': 'r', 'participantId': 'p', 'fromUtcMs': 1, 'toUtcMs': 2},
    'run_deterministic_check': {'runId': 'r', 'checkId': 'c'},
    'save_evidence': {'runId': 'r', 'evidenceIds': ['e']},
    'request_additional_observation': {'runId': 'r', 'participantId': 'p', 'observationType': 'position'},
}
tool_cases = []
for name, value in tool_bases.items():
    tool_cases.append((name, 'valid', value))
    tool_cases.append((name, 'extra', {**value, 'extra': 1}))
    for key in value:
        x = copy.deepcopy(value)
        del x[key]
        tool_cases.append((name, 'missing ' + key, x))
        for replacement in [None, True, -1, 0, 1.5, 9007199254740992, '', 'x\n', 'x' * 81, [], ['e', 'e'], {}]:
            tool_cases.append((name, key + ' ' + repr(replacement), {**value, key: replacement}))

node = r"""
import { validateTelemetryEnvelopeV2 } from './shared-contracts/src/envelope.mjs';
import { validateToolCall } from './testing-system/src/controller.mjs';
let input = ''; for await (const chunk of process.stdin) input += chunk;
const data = JSON.parse(input);
process.stdout.write(JSON.stringify({envelopes:data.envelopes.map(x => validateTelemetryEnvelopeV2(x).ok), tools:data.tools.map(([name,args]) => validateToolCall(name,args).ok)}));
"""
payload = {'envelopes': [x for _, x in cases], 'tools': [[name, value] for name, _, value in tool_cases]}
result = subprocess.run(['node', '--input-type=module', '-e', node], cwd=ROOT, input=json.dumps(payload, ensure_ascii=True), text=True, capture_output=True, check=True)
actual = json.loads(result.stdout)
validator = Draft202012Validator(schema)
failures = []
for (name, value), got in zip(cases, actual['envelopes'], strict=True):
    expected = validator.is_valid(value)
    if expected != got:
        failures.append(f'envelope {name}: schema={expected} runtime={got}')
for (name, label, value), got in zip(tool_cases, actual['tools'], strict=True):
    tool_schema = {**tools['tools'][name], '$schema': 'https://json-schema.org/draft/2020-12/schema', '$defs': tools['$defs']}
    expected = Draft202012Validator(tool_schema).is_valid(value)
    if expected != got:
        failures.append(f'tool {name} {label}: schema={expected} runtime={got}')
if failures:
    raise SystemExit('\n'.join(failures))
print(f'Passed {len(cases)} envelope and {len(tool_cases)} tool JSON-domain differential cases.')
