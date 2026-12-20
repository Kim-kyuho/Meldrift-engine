import assert from 'node:assert/strict';

// The tests come from Meldrift Code, which uses Vitest. This covers the matchers they use.

// Like Vitest's toEqual, properties that are undefined do not count.
function withoutUndefined(value) {
  if (Array.isArray(value)) {
    return value.map(withoutUndefined);
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .map(([key, item]) => [key, withoutUndefined(item)]),
    );
  }
  return value;
}

function matchesObject(actual, expected) {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length &&
      expected.every((item, index) => matchesObject(actual[index], item));
  }
  if (expected && typeof expected === 'object') {
    return Boolean(actual) && typeof actual === 'object' &&
      Object.entries(expected).every(([key, item]) => matchesObject(actual[key], item));
  }
  return Object.is(actual, expected);
}

class ArrayContaining {
  constructor(items) {
    this.items = items;
  }

  matches(actual) {
    return Array.isArray(actual) && this.items.every(item => actual.some(entry => isDeepEqual(entry, item)));
  }
}

function isDeepEqual(actual, expected) {
  try {
    assert.deepEqual(withoutUndefined(actual), withoutUndefined(expected));
    return true;
  } catch {
    return false;
  }
}

function assertEqual(actual, expected) {
  if (expected instanceof ArrayContaining) {
    assert.ok(expected.matches(actual), `${JSON.stringify(actual)} does not contain every item of ${JSON.stringify(expected.items)}`);
    return;
  }
  assert.deepEqual(withoutUndefined(actual), withoutUndefined(expected));
}

export function expect(actual) {
  return {
    toBe: expected => assert.equal(actual, expected),
    toEqual: expected => assertEqual(actual, expected),
    toMatchObject: expected => assert.ok(matchesObject(actual, expected), `${JSON.stringify(actual)} does not match ${JSON.stringify(expected)}`),
    toContain: item => assert.ok(actual.includes(item), `${JSON.stringify(actual)} does not contain ${JSON.stringify(item)}`),
    toMatch: pattern => assert.match(actual, pattern),
    toHaveLength: length => assert.equal(actual.length, length),
    toBeNull: () => assert.equal(actual, null),
    toBeUndefined: () => assert.equal(actual, undefined),
    toBeGreaterThan: value => assert.ok(actual > value, `${actual} is not greater than ${value}`),
    toBeGreaterThanOrEqual: value => assert.ok(actual >= value, `${actual} is less than ${value}`),
    toBeLessThan: value => assert.ok(actual < value, `${actual} is not less than ${value}`),
    toBeLessThanOrEqual: value => assert.ok(actual <= value, `${actual} is greater than ${value}`),
    not: {
      toBeNull: () => assert.notEqual(actual, null),
      toEqual: expected => assert.notDeepEqual(withoutUndefined(actual), withoutUndefined(expected)),
      toContain: item => assert.ok(!actual.includes(item), `${JSON.stringify(actual)} contains ${JSON.stringify(item)}`),
    },
  };
}

expect.arrayContaining = items => new ArrayContaining(items);
