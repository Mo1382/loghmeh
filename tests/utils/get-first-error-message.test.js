import { describe, expect, test } from "vitest";

import { getFirstErrorMessage } from "@/utils/get-first-error-message";

describe("when messages is an array", () => {
  test("returns the first non-empty string", () => {
    expect(getFirstErrorMessage(["", "خطای اول", "خطای دوم"])).toBe("خطای اول");
  });

  test("skips non-string values", () => {
    expect(getFirstErrorMessage([null, undefined, 123, "خطا"])).toBe("خطا");
  });

  test("skips whitespace-only strings", () => {
    expect(getFirstErrorMessage(["", "   ", "\n\t", "خطای معتبر"])).toBe(
      "خطای معتبر"
    );
  });

  test("returns an empty string when all messages are empty or invalid", () => {
    expect(getFirstErrorMessage(["", "  ", null, undefined, 123, false])).toBe(
      ""
    );
  });

  test("returns an empty string for an empty array", () => {
    expect(getFirstErrorMessage([])).toBe("");
  });

  test("preserves whitespace around a valid message", () => {
    expect(getFirstErrorMessage(["  خطای معتبر  "])).toBe("  خطای معتبر  ");
  });
});

describe("when messages is a string", () => {
  test("returns a non-empty string", () => {
    expect(getFirstErrorMessage("خطای فرم")).toBe("خطای فرم");
  });

  test("returns an empty string for an empty string", () => {
    expect(getFirstErrorMessage("")).toBe("");
  });

  test("returns an empty string for a whitespace-only string", () => {
    expect(getFirstErrorMessage("   \n\t  ")).toBe("");
  });

  test("preserves whitespace around a valid message", () => {
    expect(getFirstErrorMessage("  خطای فرم  ")).toBe("  خطای فرم  ");
  });
});

describe("when messages is neither an array nor a string", () => {
  test.each([null, undefined, 0, 123, false, true, {}])(
    "returns an empty string for unsupported input: %s",
    (value) => {
      expect(getFirstErrorMessage(value)).toBe("");
    }
  );
});
