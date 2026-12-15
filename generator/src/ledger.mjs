import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA_VERSION } from './contracts.mjs';

/**
 * Append-only durable campaign ledger (`ledger.ndjson`). Tracks run/attempt
 * state transitions and supports deterministic accepted-attempt selection.
 */
export class CampaignLedger {
  constructor(ledgerPath) {
    this.ledgerPath = ledgerPath;
    mkdirSync(dirname(ledgerPath), { recursive: true });
    this.entries = existsSync(ledgerPath)
      ? readFileSync(ledgerPath, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];
  }

  record(entry) {
    const row = {
      schemaVersion: SCHEMA_VERSION,
      tsUtcMs: Date.now(),
      ...entry,
    };
    appendFileSync(this.ledgerPath, `${JSON.stringify(row)}\n`, { mode: 0o600 });
    this.entries.push(row);
    return row;
  }

  finalizedRunIds() {
    const done = new Set();
    for (const e of this.entries) {
      if (e.state === 'FINALIZED') done.add(e.runId);
    }
    return done;
  }

  attemptsFor(runId) {
    const byAttempt = new Map();
    for (const e of this.entries) {
      if (e.runId === runId && e.attemptId) byAttempt.set(e.attemptId, e);
    }
    return [...byAttempt.values()];
  }

  /** Deterministic rule: lowest attemptId among FINALIZED attempts. */
  acceptedAttempt(runId) {
    const valid = this.attemptsFor(runId)
      .filter((a) => a.state === 'FINALIZED')
      .sort((a, b) => a.attemptId.localeCompare(b.attemptId));
    return valid[0] ?? null;
  }
}
