/** An abstaining model can complete a demonstration; adapter failures cannot. */
export function isCompletedModelDemo(report, modelStatuses) {
  return report?.deterministicCounts?.PASS === 1 && report?.deterministicCounts?.FAIL === 1
    && Array.isArray(report.lockedRuns) && report.lockedRuns.length === 2
    && Array.isArray(modelStatuses) && modelStatuses.length === 2
    && modelStatuses.every((status) => status === 'OK');
}
