// A small `expect` over node:assert, so the ported tests read as they did.
import assert from "node:assert/strict"

process.env.TZ = "UTC"

function matchObject(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected) || (typeof actual === "object" && actual !== null && JSON.stringify(actual) === JSON.stringify(expected))
  if (actual === null || typeof actual !== "object") return false
  if (Array.isArray(expected)) return Array.isArray(actual) && expected.length === actual.length && expected.every((item, index) => matchObject(actual[index], item))
  return Object.entries(expected).every(([key, value]) => matchObject((actual as Record<string, unknown>)[key], value))
}

function matchers(actual: unknown, negate: boolean) {
  const check = (pass: boolean, message: string) => {
    if (pass === negate) assert.fail(`${negate ? "not " : ""}${message}`)
  }
  return {
    toBe: (expected: unknown) => (negate ? assert.notStrictEqual(actual, expected) : assert.strictEqual(actual, expected)),
    toEqual: (expected: unknown) => (negate ? assert.notDeepStrictEqual(actual, expected) : assert.deepStrictEqual(actual, expected)),
    toHaveLength: (length: number) => check((actual as { length: number }).length === length, `length ${(actual as { length: number }).length} to be ${length}`),
    toContain: (item: unknown) => check(typeof actual === "string" ? actual.includes(String(item)) : (actual as unknown[]).includes(item), `${JSON.stringify(actual)?.slice(0, 400)} to contain ${JSON.stringify(item)}`),
    toMatch: (pattern: RegExp | string) => check(typeof pattern === "string" ? String(actual).includes(pattern) : pattern.test(String(actual)), `${JSON.stringify(actual)?.slice(0, 400)} to match ${pattern}`),
    toMatchObject: (expected: unknown) => check(matchObject(actual, expected), `${JSON.stringify(actual)?.slice(0, 400)} to match ${JSON.stringify(expected)}`),
    toBeNull: () => check(actual === null, `${String(actual)} to be null`),
    toBeUndefined: () => check(actual === undefined, `${String(actual)} to be undefined`),
    toBeTruthy: () => check(!!actual, `${String(actual)} to be truthy`),
    toBeFalsy: () => check(!actual, `${String(actual)} to be falsy`),
    toBeGreaterThan: (value: number) => check((actual as number) > value, `${String(actual)} > ${value}`),
    toBeLessThan: (value: number) => check((actual as number) < value, `${String(actual)} < ${value}`),
    toBeLessThanOrEqual: (value: number) => check((actual as number) <= value, `${String(actual)} <= ${value}`),
    toBeGreaterThanOrEqual: (value: number) => check((actual as number) >= value, `${String(actual)} >= ${value}`),
    toThrow: (pattern?: RegExp | string) => {
      let error: unknown
      try {
        ;(actual as () => unknown)()
      } catch (caught) {
        error = caught
      }
      const message = error instanceof Error ? error.message : String(error)
      const pass = error !== undefined && (!pattern || (typeof pattern === "string" ? message.includes(pattern) : pattern.test(message)))
      check(pass, `to throw ${pattern ?? ""} (got ${error === undefined ? "nothing" : message})`)
    },
  }
}

export function expect(actual: unknown) {
  return {
    ...matchers(actual, false),
    not: matchers(actual, true),
    rejects: {
      toThrow: async (pattern?: RegExp | string) => {
        try {
          await actual
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (pattern && !(typeof pattern === "string" ? message.includes(pattern) : pattern.test(message))) assert.fail(`rejected with ${message}, wanted ${pattern}`)
          return
        }
        assert.fail("expected a rejection")
      },
    },
  }
}

export { describe, test } from "node:test"
