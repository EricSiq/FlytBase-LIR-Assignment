import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ml_engine.fixture_evaluation import evaluate_grouped_research_fixtures


def fixture():
    def row(case, family, split, label, interval, gap):
        return {'caseId': case, 'scenarioFamily': family, 'split': split, 'label': label,
                'features': {'interArrivalP95Ms': interval, 'observedSeqGapsCount': gap,
                             'lastObservedAgeMs': interval, 'clockBounded': True,
                             'seqContinuityValid': True, 'clockUncertaintyMs': 0}}
    return [row('tr1', 'train-family', 'train', 'negative', 100, 0),
            row('tr2', 'train-family', 'train', 'negative', 200, 1),
            row('tr3', 'train-family', 'train', 'positive', 1500, 3),
            row('tr4', 'train-family', 'train', 'positive', 2000, 4),
            row('v1', 'validation-family', 'validation', 'negative', 130, 0),
            row('v2', 'validation-family', 'validation', 'positive', 1700, 3),
            row('h1', 'test-family', 'held-out-test', 'negative', 150, 0),
            row('h2', 'test-family', 'held-out-test', 'positive', 1800, 3),
            row('h3', 'test-family', 'held-out-test', 'unknown', 150, 0),
            row('h4', 'test-family', 'held-out-test', 'positive', 10000, 3)]


class FixtureEvaluationTests(unittest.TestCase):
    def test_grouped_fixture_metrics_and_held_out_mutation(self):
        rows = fixture()
        result = evaluate_grouped_research_fixtures(rows, dataset_kind='fabricated-engineering-fixture')
        self.assertEqual(result['status'], 'fabricated-fixture-only-not-model-evaluation')
        self.assertFalse(result['datasetApproved'])
        metrics = result['heldOutFamilies']['test-family']
        self.assertEqual(metrics['model']['unknownLabel'], 1)
        self.assertEqual(metrics['model']['abstained'], 1)
        self.assertEqual(metrics['noModel']['fp'], 1)
        changed = copy.deepcopy(rows)
        changed[-1]['features']['interArrivalP95Ms'] = 150
        changed[-1]['label'] = 'negative'
        again = evaluate_grouped_research_fixtures(changed, dataset_kind='fabricated-engineering-fixture')
        self.assertEqual(result['threshold'], again['threshold'])
        self.assertEqual(result['trainingRows'], again['trainingRows'])

    def test_rejects_cross_split_family_duplicate_and_unapproved_kind(self):
        rows = fixture()
        rows[-1]['scenarioFamily'] = 'train-family'
        with self.assertRaisesRegex(ValueError, 'cross-split-family'):
            evaluate_grouped_research_fixtures(rows, dataset_kind='fabricated-engineering-fixture')
        rows = fixture(); rows[-1]['caseId'] = rows[0]['caseId']
        with self.assertRaises(ValueError):
            evaluate_grouped_research_fixtures(rows, dataset_kind='fabricated-engineering-fixture')
        rows = fixture(); rows[-1]['features'] = copy.deepcopy(rows[0]['features'])
        with self.assertRaisesRegex(ValueError, 'cross-split-duplicate-features'):
            evaluate_grouped_research_fixtures(rows, dataset_kind='fabricated-engineering-fixture')
        with self.assertRaisesRegex(ValueError, 'fixture-only'):
            evaluate_grouped_research_fixtures(fixture(), dataset_kind='v5')
