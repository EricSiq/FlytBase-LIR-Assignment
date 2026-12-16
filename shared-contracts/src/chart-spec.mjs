const ownKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

// Shape validation does not establish authorization, timestamp bounds or provenance.
export function validateChartSpecV1(value) {
  if (!ownKeys(value, ['schemaVersion', 'metric', 'unit', 'timeBasis', 'points']) || value.schemaVersion !== 1 || value.timeBasis !== 'source-relative-ms' || !((value.metric === 'positionAgeMs' && value.unit === 'ms') || (value.metric === 'sequenceGapCount' && value.unit === 'count')) || !Array.isArray(value.points) || value.points.length < 1 || value.points.length > 200) return false;
  return value.points.every((point) => ownKeys(point, ['offsetMs', 'value', 'evidenceRef']) && Number.isSafeInteger(point.offsetMs) && point.offsetMs >= 0 && (point.value === null || (typeof point.value === 'number' && Number.isFinite(point.value) && point.value >= 0 && point.value <= Number.MAX_SAFE_INTEGER && (value.metric !== 'sequenceGapCount' || Number.isSafeInteger(point.value)))) && isValidOpaqueId(point.evidenceRef));
}
import { isValidOpaqueId } from './envelope.mjs';
