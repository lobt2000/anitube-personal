import assert from 'node:assert/strict';
import { decideOnboarding } from '../src/lib/onboardingGate';

assert.equal(decideOnboarding({ flag: null, titleCount: 0 }), 'show');
assert.equal(decideOnboarding({ flag: null, titleCount: 5 }), 'mark_done');
assert.equal(decideOnboarding({ flag: '1', titleCount: 0 }), 'skip');
assert.equal(decideOnboarding({ flag: '1', titleCount: 9 }), 'skip');
