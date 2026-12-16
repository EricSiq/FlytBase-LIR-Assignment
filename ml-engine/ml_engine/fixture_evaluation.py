"""Leakage-resistant engineering evaluation for explicitly synthetic fixtures only.

This module has no dataset loader or approval override. Its results do not approve
datasets, models, blind boundaries, or operational use.
"""
from math import isfinite
from time import perf_counter

from .engine import FEATURES, fit_logistic, score_window

_FIELDS = {'caseId', 'scenarioFamily', 'split', 'label', 'features'}
_SPLITS = frozenset(('train', 'validation', 'held-out-test'))
_THRESHOLDS = (0.25, 0.35, 0.45, 0.5, 0.55, 0.65, 0.75)


def _validate(rows):
    if not isinstance(rows, list) or not 6 <= len(rows) <= 10000:
        raise ValueError('invalid-fixture-size')
    families, ids, splits, feature_splits = {}, set(), set(), {}
    for row in rows:
        if not isinstance(row, dict) or set(row) != _FIELDS:
            raise ValueError('invalid-fixture-row')
        case, family, split, label, features = (row[k] for k in ('caseId', 'scenarioFamily', 'split', 'label', 'features'))
        if not all(isinstance(x, str) and 1 <= len(x) <= 80 and all(c.isascii() and (c.isalnum() or c in '._-') for c in x) for x in (case, family)) or case in ids or split not in _SPLITS or label not in ('positive', 'negative', 'unknown'):
            raise ValueError('invalid-fixture-identity-or-label')
        if family in families and families[family] != split:
            raise ValueError('cross-split-family')
        if not isinstance(features, dict) or set(features) != set(FEATURES) | {'clockBounded', 'seqContinuityValid', 'clockUncertaintyMs'}:
            raise ValueError('invalid-fixture-features')
        for name in FEATURES:
            x = features[name]
            if x is not None and (type(x) not in (int, float) or not isfinite(x) or x < 0):
                raise ValueError('invalid-fixture-feature')
        if type(features['clockBounded']) is not bool or type(features['seqContinuityValid']) is not bool:
            raise ValueError('invalid-fixture-flags')
        uncertainty = features['clockUncertaintyMs']
        if uncertainty is not None and (type(uncertainty) not in (int, float) or not isfinite(uncertainty) or uncertainty < 0):
            raise ValueError('invalid-fixture-clock')
        signature = tuple(features[key] for key in (*FEATURES, 'clockBounded', 'seqContinuityValid', 'clockUncertaintyMs'))
        if signature in feature_splits and feature_splits[signature] != split:
            raise ValueError('cross-split-duplicate-features')
        feature_splits[signature] = split
        ids.add(case); splits.add(split); families[family] = split
    if splits != _SPLITS:
        raise ValueError('missing-fixture-split')


def _features_usable(features):
    return (features['clockBounded'] is True and features['seqContinuityValid'] is True
            and features['clockUncertaintyMs'] is not None and all(features[name] is not None for name in FEATURES))


def _metrics(predictions):
    counts = {'tp': 0, 'fp': 0, 'tn': 0, 'fn': 0, 'abstained': 0, 'unknownLabel': 0}
    for label, decision in predictions:
        if label == 'unknown': counts['unknownLabel'] += 1; continue
        if decision is None: counts['abstained'] += 1; continue
        key = ('tp' if decision else 'fn') if label == 'positive' else ('fp' if decision else 'tn')
        counts[key] += 1
    ratio = lambda numerator, denominator: numerator / denominator if denominator else None
    return {**counts, 'precision': ratio(counts['tp'], counts['tp'] + counts['fp']),
            'recallOnDecided': ratio(counts['tp'], counts['tp'] + counts['fn']),
            'falsePositiveRateOnDecided': ratio(counts['fp'], counts['fp'] + counts['tn']),
            'coverageOnKnown': ratio(counts['tp'] + counts['fp'] + counts['tn'] + counts['fn'], counts['tp'] + counts['fp'] + counts['tn'] + counts['fn'] + counts['abstained'])}


def evaluate_grouped_research_fixtures(rows, *, dataset_kind):
    """Evaluate fabricated fixtures; held-out data never affects fitting or threshold.

    `dataset_kind` is a disclosure, not an authorization or provenance check. Do not
    pass v4/v5 or operational data; no file input or release approval is provided.
    """
    if dataset_kind != 'fabricated-engineering-fixture':
        raise ValueError('fixture-only')
    _validate(rows)
    train = [(tuple(row['features'][name] for name in FEATURES), int(row['label'] == 'positive'))
             for row in rows if row['split'] == 'train' and row['label'] != 'unknown' and _features_usable(row['features'])]
    model = fit_logistic(train)
    validation = [(row['label'], score_window(model, row['features'])) for row in rows if row['split'] == 'validation' and row['label'] != 'unknown']
    eligible = [(label, result['score']) for label, result in validation if not result['abstained']]
    if {label for label, _ in eligible} != {'positive', 'negative'}:
        raise ValueError('validation-requires-both-scored-classes')
    # Select by balanced accuracy on validation only; ties prefer the higher threshold.
    def validation_score(threshold):
        positive = [score >= threshold for label, score in eligible if label == 'positive']
        negative = [score < threshold for label, score in eligible if label == 'negative']
        return (sum(positive) / len(positive) + sum(negative) / len(negative)) / 2
    threshold = max(_THRESHOLDS, key=lambda x: (validation_score(x), x))
    grouped = {}
    elapsed = []
    for row in rows:
        if row['split'] != 'held-out-test': continue
        start = perf_counter(); result = score_window(model, row['features']); elapsed.append((perf_counter() - start) * 1000)
        decision = None if result['abstained'] else result['score'] >= threshold
        group = grouped.setdefault(row['scenarioFamily'], {'noModel': [], 'deterministic': [], 'model': []})
        # A transparent baseline: inspect all windows. A fixed gap rule abstains on missing sequence.
        gap = row['features']['observedSeqGapsCount']
        rule = None if gap is None or not row['features']['seqContinuityValid'] else gap > 0
        for key, value in (('noModel', True), ('deterministic', rule), ('model', decision)):
            group[key].append((row['label'], value))
    ordered = sorted(elapsed)
    return {'status': 'fabricated-fixture-only-not-model-evaluation', 'datasetApproved': False,
            'blindEvaluationStatus': 'BLOCKED', 'threshold': threshold, 'thresholdSource': 'validation-only',
            'trainingRows': len(train), 'heldOutFamilies': {family: {key: _metrics(value) for key, value in metrics.items()} for family, metrics in sorted(grouped.items())},
            'latencyMs': {'count': len(ordered), 'p50': ordered[(len(ordered)-1)//2] if ordered else None,
                          'p95': ordered[(95*len(ordered)+99)//100-1] if ordered else None},
            'calibration': 'not-computed-uncalibrated-fixture'}
