"""Compare legacy serialized contracts with runtime validation (requires jsonschema)."""
import copy
import json
import subprocess
import datetime
from pathlib import Path
from jsonschema import Draft202012Validator, FormatChecker

root = Path(__file__).resolve().parents[2]
base = {
    'marker': {'schemaVersion': 1, 'incidentId': 'i', 'eventId': 'e', 'actorId': 'a', 'createdAtUtcMs': 1, 'audience': 'all', 'label': 'x', 'geometry': {'kind': 'point', 'lat': 0, 'lon': 0}},
    'freshness': {'schemaVersion': 1, 'deviceId': 'd', 'state': 'live', 'policyVersion': 'v1', 'observedAtUtcMs': 1},
    'requirement': {'id': 'r', 'version': '1', 'userIntent': 'x', 'invariant': 'x', 'checkId': 'c', 'requiredEvidence': ['e'], 'unknownConditions': [], 'policyVersion': 'v1'},
    'finding': {'schemaVersion': 1, 'findingId': 'f', 'requirementId': 'r', 'requirementVersion': '1', 'scenarioId': 's', 'runId': 'r', 'verdict': 'PASS', 'evidenceRefs': ['e'], 'ruleId': 'r', 'policyVersion': '1', 'observedAt': '2026-12-16T00:00:00Z', 'uncertainty': [], 'reproduction': ''},
    'budget': {'maxToolCalls': 1, 'maxModelCalls': 1, 'maxWallClockMs': 1, 'maxArtifactBytes': 1},
    'telemetry': {'schemaVersion': 1, 'deviceId': 'd', 'sourceTimestampUtcMs': 1, 'position': {'lat': 0, 'lon': 0}, 'extensions': {}},
}
checker = FormatChecker()
@checker.checks('date-time', raises=(ValueError, TypeError))
def check_datetime(value):
    if not isinstance(value, str):
        return True
    parsed = datetime.datetime.fromisoformat(value.replace('z', '+00:00').replace('Z', '+00:00').replace('t', 'T'))
    return 'T' in value.upper() and parsed.tzinfo is not None

schemas = {}
for name in base:
    path = root / (f'shared-contracts/schemas/{name}.v1.schema.json' if name in ('marker', 'freshness', 'telemetry') else f'testing-system/contracts/{name}.schema.json')
    schemas[name] = Draft202012Validator(json.loads(path.read_text(encoding='utf-8')), format_checker=checker)
cases = []
values = [None, True, -1, 0, 1.5, 9007199254740992, '', 'x\n', '😀' * 100, [], {}, 'x' * 1001]
for name, obj in base.items():
    cases.append((name, 'valid', obj))
    for key in obj:
        missing = copy.deepcopy(obj); del missing[key]
        cases.append((name, 'missing ' + key, missing))
        for value in values:
            cases.append((name, key + ' ' + repr(value)[:30], {**obj, key: value}))
    cases.append((name, 'extra', {**obj, 'extra': 1}))
cases.extend([
    ('marker', 'geometry extra', {**base['marker'], 'geometry': {'kind':'point','lat':0,'lon':0,'x':1}}),
    ('finding', 'bad date', {**base['finding'], 'observedAt':'2026-02-30T00:00:00Z'}),
    ('finding', 'date only', {**base['finding'], 'observedAt':'2026-12-16'}),
    ('finding', 'missing review evidence', {**base['finding'], 'humanReview': {'reviewStatus':'confirmed'}}),
    ('freshness', 'newline policy', {**base['freshness'], 'policyVersion':'x\ny'}),
    ('telemetry', 'unsafe extension', {**base['telemetry'], 'extensions': {'__proto__': 1}}),
])
script = """import {validateMarkerEvent,validateFreshnessView,normalizeTelemetry} from './shared-contracts/src/validate.mjs'; import {validateRequirement,validateFinding,validateBudget} from './testing-system/src/validate.mjs'; let s='';for await(const c of process.stdin)s+=c;const f={marker:validateMarkerEvent,freshness:validateFreshnessView,telemetry:normalizeTelemetry,requirement:validateRequirement,finding:validateFinding,budget:validateBudget};process.stdout.write(JSON.stringify(JSON.parse(s).map(([n,v])=>f[n](v))));"""
r = subprocess.run(['node','--input-type=module','-e',script], cwd=root, input=json.dumps([[n,v] for n,_,v in cases]), text=True, capture_output=True, check=True)
actual = json.loads(r.stdout)
failures = []
for (name, label, value), result in zip(cases, actual, strict=True):
    got = result['ok']
    if name == 'telemetry':
        # The v1 function normalizes permissive input; its schema describes the output.
        if got and not schemas[name].is_valid(result['value']):
            failures.append(f'telemetry: {label}: normalized output violates schema')
        continue
    expected = schemas[name].is_valid(value)
    if expected != got:
        failures.append(f'{name}: {label}: schema={expected}, runtime={got}')
if failures:
    print('\n'.join(failures))
    raise SystemExit(1)
print(f'Passed {len(cases)} legacy validator cases, including telemetry normalized-output checks.')
