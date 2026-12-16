import unittest
from foundation.windows import select_window, interarrival_summary
from foundation.replay import relative_replay_time
from foundation.readiness import report_readiness
from foundation.chart import prepare_points


class FoundationTests(unittest.TestCase):
    def test_as_of_window_and_scope(self):
        common = {"runId": "r", "participantId": "p", "deviceId": "d", "topic": "marker"}
        args = dict(run_id="r", participant_id="p", device_id="d", topic="marker", start_ms=10, end_ms=20)
        records = [{**common, "observedUtcMs": n} for n in (20, 10, 21)]
        selected = select_window(records, **args)
        self.assertEqual([r["observedUtcMs"] for r in selected], [10, 20])
        self.assertEqual(selected, select_window(records + [{**common, "observedUtcMs": 100}], **args))
        self.assertEqual(interarrival_summary(selected), {"meanMs": 10, "maxMs": 10, "p95Ms": 10})
        self.assertEqual(interarrival_summary(selected[:1])["meanMs"], None)
        with self.assertRaisesRegex(ValueError, "scope-mismatch"):
            select_window([{**common, "runId": "other", "observedUtcMs": 10}], **args)
        with self.assertRaisesRegex(ValueError, "forbidden"):
            select_window([{**common, "observedUtcMs": 10, "faultName": "x"}], **args)

    def test_replay_never_invents_utc(self):
        result = relative_replay_time(2500, 1000)
        self.assertEqual(result["relativeTimeMs"], 1.5)
        self.assertIsNone(result["sourceUtcMs"])
        self.assertEqual(relative_replay_time(999, 1000)["clockDomain"], "unknown")

    def test_readiness_does_not_grant_approval(self):
        report = report_readiness({"dataset-release-approved": True})
        self.assertEqual(report["P3"]["status"], "UNVERIFIED")
        self.assertEqual(report["P3"]["missing"], [])
        self.assertIn("deployed-isolation-independently-reviewed", report["P7"]["missing"])

    def test_chart_preserves_gap_and_denies_unscoped_reference(self):
        points = [{"observedUtcMs": 2, "value": None, "evidenceRef": "a"}, {"observedUtcMs": 1, "value": 4, "evidenceRef": "a"}]
        result = prepare_points(points, permitted_evidence_refs={"a"}, start_ms=0, end_ms=3)
        self.assertEqual([p["value"] for p in result], [4, None])
        with self.assertRaisesRegex(ValueError, "scope-denied"):
            prepare_points(points, permitted_evidence_refs=set(), start_ms=0, end_ms=3)


if __name__ == "__main__":
    unittest.main()
