import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isStress } from '../src/derive-v4.mjs';

test('kick before a fault is not an overlap, but a simultaneous kick is', () => {
  const timed = { kind: 'socket-refuse', startSeconds: 55, durationSeconds: 24 };
  assert.equal(isStress([{ kind: 'socket-kick', startSeconds: 49 }, timed]), false);
  assert.equal(isStress([{ kind: 'socket-kick', startSeconds: 55 }, timed]), false);
  assert.equal(isStress([timed, { kind: 'socket-kick', startSeconds: 55 }]), true);
  assert.equal(isStress([{ kind: 'socket-drop', startSeconds: 20, durationSeconds: 10, value: 51 }]), true);
  assert.equal(isStress([{ kind: 'socket-kick', startSeconds: 79 }, timed]), false);
});
