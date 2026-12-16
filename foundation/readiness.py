"""Report project prerequisites without evaluating or granting approvals."""

PHASE_GATES = {
    "P3": ("dataset-release-approved",),
    "P4": ("transaction-and-recovery-verified",),
    "P5": ("deployed-isolation-independently-reviewed", "interface-and-compose-verified"),
    "P6": ("licensed-log-and-privacy-approved", "replay-and-timing-verified"),
    "P7": ("dataset-release-approved", "deployed-isolation-independently-reviewed", "transaction-and-recovery-verified", "interface-and-compose-verified", "licensed-log-and-privacy-approved", "replay-and-timing-verified", "held-out-evaluation-reviewed"),
}


def report_readiness(assertions=None):
    """Return missing prerequisites; caller claims are explicitly unverified."""
    assertions = {} if assertions is None else assertions
    if not isinstance(assertions, dict):
        raise ValueError("invalid-assertions")
    return {phase: {"status": "UNVERIFIED", "missing": [gate for gate in gates if assertions.get(gate) is not True]} for phase, gates in PHASE_GATES.items()}
