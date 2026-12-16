/** Only a complete, in-budget run with retained evidence can meet pilot expectations. */
export function pilotMeetsExpectations(plan, results, budgetExceeded) {
  return budgetExceeded === false && Array.isArray(plan?.cases) && Array.isArray(results)
    && results.length === plan.cases.length
    && results.every((r, index) => r.id === plan.cases[index].id && r.expected === plan.cases[index].expected
      && r.verdict === plan.cases[index].expected && r.evidenceCaptured === true && r.targetGuard === 'passed'
      && (r.id !== 'missing-evidence' || r.underlyingVerdict === 'PASS'));
}
