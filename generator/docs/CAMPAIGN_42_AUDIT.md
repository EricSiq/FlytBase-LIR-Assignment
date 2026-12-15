# Campaign 42 data audit

Status: **not approved for model training or freshness evaluation**. The original campaign artifacts remain unchanged.

## Verified

- The manifest lists 200 distinct accepted runs with the planned 120/40/20/20 split and 200 distinct seeds. There are 60 runs without injected faults.
- All seven listed artifact hashes for each accepted attempt matched; each checksum file also matched the corresponding hash in the dataset manifest. These checks show consistency with the manifests, not that those manifests are independently trusted or that the labels are correct.
- All accepted attempt manifests report the same runtime source digest and label policy version 2. Recording windows were 120,000–120,048 ms. Code changes to the generator and validator during resumption were not captured by an immutable generator digest.
- Delivery labels: 884,763 delivered, 6,643 confirmed dropped and 50,989 unknown, totaling 942,395. Unknown is not a negative label. Counts by reason: 20,792 simulator disconnected; 21,001 client disconnected at backend emission; 9,123 unobserved missing; 73 event topic unobserved.

## Release blockers

1. Policy v2's silence handling evaluates only the nominal delayed and stale thresholds. With nonzero clock uncertainty it can transition to unknown and never later transition to delayed or stale, even if no further event arrives. Across the dataset, 7,362 unknown freshness intervals last more than three seconds, with a maximum of 31,493 ms; these intervals warrant review and are not all independently proven wrong. A deterministic reproduction demonstrates the defect. The generator has been corrected and its label policy incremented to 3; the campaign's existing v2 labels have not been replaced or revalidated.
2. The nominal `test-stress` subset has 20 runs, but only 6 actually exceed the in-range delay/drop limits or contain overlapping faults; 6 are fault-free. This does not implement the original proposal for 20 stronger or overlapping runs. Do not report the 20 as a uniformly out-of-distribution test set.
3. There are 2,551 delivered labels where recorded client wall time precedes source time by 1–2 ms. The current labeler clamps these raw differences to zero. They fall within the reported provisional clock estimates, but exact one-way latency cannot be established from these samples.
4. The freshness transition records contain 496,550 null states, including 488,135 uncertainty-boundary transitions, and no `unavailable` state. This is not class-duration prevalence: these records are transitions, not equally weighted samples. Test coverage of unavailable information is absent from this dataset.
5. The 50,989 unknown delivery outcomes include 9,123 unexplained missing messages; they should remain unknown pending investigation. The raw source/backend/client logs are retained, but file integrity and nonempty evidence do not prove logging was complete or all labels are correct.
6. The clock drift estimate assumes shared host time; it is not a demonstrated upper bound on timestamp error. The generator and labeler version changes made during campaign generation are not fully attributable to individual runs by code digest. The comparison pilot used shortened runs; one-hour end-to-end production capacity has not been independently established under a controlled, fixed-version benchmark.

## Next steps

Keep the campaign immutable. Independently validate the policy-v3 oracle, replay raw evidence into a separate versioned derivative, and compare transitions, counts and uncertainty around boundary cases. Investigate unexplained missing messages and clock anomalies. Decide whether to add genuinely stronger/overlapping stress scenarios, and create an explicit unavailable-information test set. Record generator and labeler code digests and check quality gates before publishing any derivative. Validate product behavior separately through the browser; the provided E2E suite was not demonstrated against a running stack.

## Policy-v3 research derivative

Raw evidence was replayed into `output/campaign-42-labels-v3-900ca90b-594b-4f96-ae57-98e95f72a9e4`. The original campaign remains unchanged. Its manifest records the source manifest and checksum hashes, source attempt for each run, labeler source hashes, per-run output hashes and limitations. All 200 derivative files passed a separate hash, count, policy-version and per-topic transition-order check. The freshness transition counts are 486,432 live, 433,424 delayed, 15,521 stale, 10,419 disconnected and 506,509 unknown. These are counts of transitions, not independent examples or proportions of time. Frequent short delayed transitions can occur around the one-second threshold on one-second topics.

Delivery outcome totals remain 884,763 delivered, 6,643 confirmed dropped and 50,989 unknown. Investigation found that 9,111 of the 9,123 previously unexplained missing messages have backend emission evidence before the collector subscribed; they remain unknown, now with a subscription-related reason. Twelve events remain `unobserved-missing`, all from `train-110`: their source timestamps are within 1 ms of `sim-offline` activation and there is no matching backend evidence. This suggests a link-boundary race but does not prove the cause. The policy-v3 output explicitly preserves all 2,551 negative wall-clock differences as raw values and sets the corresponding exact latency to null rather than clamping it to zero.

The derivative is **research-only**, not a certified training dataset. The oracle still requires independent validation across scenarios, the observed clock estimate is not a guaranteed bound, provenance of the original generator versions is incomplete, and the proposed stress and unavailable coverage remains missing. Do not promote this derivative to a release until these issues have been resolved and the raw evidence and test policy are independently reviewed.
