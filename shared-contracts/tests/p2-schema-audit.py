"""Compare label JSON Schema and runtime on boundary cases; requires jsonschema."""
import json
import subprocess
from pathlib import Path
from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parents[2]
schema = json.loads((root / 'shared-contracts/schemas/triage-label.v1.schema.json').read_text(encoding='utf-8'))
Draft202012Validator.check_schema(schema)
base = dict(schemaVersion=1, runAliasId='run-1', participantAliasId='part-1', deviceAliasId='dev-1', topic='position', windowStartUtcMs=1, windowEndUtcMs=2, label='positive', unknownReason=None, evidenceRefs=['ev-1'], reviewerId='rev-1', reviewStatus='unverified-fixture', adjudicationNote='')
cases = [base, {**base, 'label': 'unknown', 'unknownReason': 'missing', 'evidenceRefs': []}, {**base, 'evidenceRefs': []}, {**base, 'label': 'unknown', 'unknownReason': '  '}, {**base, 'runAliasId': 'x\n'}, {**base, 'runAliasId': '..'}, {**base, 'windowEndUtcMs': 9007199254740992}, {**base, 'adjudicationNote': '😀' * 500}]
for key in base:
    cases.append({k: v for k, v in base.items() if k != key})
    for value in [None, -1, True, [], {}, '']:
        cases.append({**base, key: value})
script = """import {validateTriageLabelV1} from './shared-contracts/src/triage-label.mjs';let s='';for await(const c of process.stdin)s+=c;process.stdout.write(JSON.stringify(JSON.parse(s).map(x=>validateTriageLabelV1(x).ok)));"""
result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=root, input=json.dumps(cases), text=True, capture_output=True, check=True)
actual = json.loads(result.stdout)
validator = Draft202012Validator(schema)
for i, (case, got) in enumerate(zip(cases, actual, strict=True)):
    if validator.is_valid(case) != got:
        raise SystemExit(f'discrepancy at case {i}')
print(f'{len(cases)} schema/runtime cases passed; window ordering remains runtime-only.')
