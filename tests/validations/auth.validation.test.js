import { describe, expect, test } from "vitest";

import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginUserSchema,
  registerUserSchema,
  resetPasswordSchema,
  verificationCodeSchema,
  emailAndVerificationCodeSchema,
} from "@/validations/auth.validation";

import { USER_TITLES } from "@/constants/enums";

/**
 * ============================================================================
 * Test Helpers
 * ============================================================================
 *
 * Shared helpers keep the individual tests focused on the behavior being
 * verified instead of repeating the same safeParse/assertion logic.
 */

/**
 * Assert that a schema accepts the provided input.
 *
 * The parsed result is returned so tests can also verify transformed output.
 */
function expectValid(schema, value) {
  const result = schema.safeParse(value);

  expect(result.success).toBe(true);

  return result;
}

/**
 * Assert that a schema rejects the provided input.
 *
 * The failed result is returned so tests can inspect validation issues.
 */
function expectInvalid(schema, value) {
  const result = schema.safeParse(value);

  expect(result.success).toBe(false);

  return result;
}

/**
 * Check whether a validation issue exists at an exact path.
 *
 * Exact path matching prevents a nested or similarly named field from causing
 * a false-positive assertion.
 */
function hasIssueAtPath(result, path) {
  return result.error.issues.some(
    (issue) =>
      issue.path.length === path.length &&
      issue.path.every((value, index) => value === path[index])
  );
}

/**
 * Build a valid registration payload that can be overridden per test.
 */
function createValidRegistration(overrides = {}) {
  return {
    username: "Cook_123",
    email: "test@example.com",
    password: "Password123",
    ...overrides,
  };
}

/**
 * Build a valid login payload that can be overridden per test.
 */
function createValidLogin(overrides = {}) {
  return {
    identifier: "Cook_123",
    password: "CurrentPassword123",
    ...overrides,
  };
}

/**
 * Build a valid password-reset payload that can be overridden per test.
 */
function createValidResetPassword(overrides = {}) {
  return {
    newPassword: "NewPassword123",
    confirmPassword: "NewPassword123",
    ...overrides,
  };
}

/**
 * Build a valid password-change payload that can be overridden per test.
 */
function createValidChangePassword(overrides = {}) {
  return {
    currentPassword: "CurrentPassword123",
    newPassword: "NewPassword123",
    confirmPassword: "NewPassword123",
    ...overrides,
  };
}

/**
 * ============================================================================
 * bcrypt Password Byte Limit
 * ============================================================================
 */

const bcryptPasswordFieldCases = [
  {
    field: "registerUserSchema.password",
    path: ["password"],
    schema: registerUserSchema,
    createInput: (password) => createValidRegistration({ password }),
  },
  {
    field: "resetPasswordSchema.newPassword",
    path: ["newPassword"],
    schema: resetPasswordSchema,
    createInput: (password) =>
      createValidResetPassword({
        newPassword: password,
        confirmPassword: password,
      }),
  },
  {
    field: "changePasswordSchema.newPassword",
    path: ["newPassword"],
    schema: changePasswordSchema,
    createInput: (password) =>
      createValidChangePassword({
        newPassword: password,
        confirmPassword: password,
      }),
  },
];

const validBcryptPasswordValues = [
  {
    label: "72 ASCII bytes",
    value: "a".repeat(72),
  },
  {
    label: "36 two-byte Persian characters",
    value: "ا".repeat(36),
  },
  {
    label: "18 four-byte emoji",
    value: "😀".repeat(18),
  },
];

const invalidBcryptPasswordValues = [
  {
    label: "73 ASCII bytes",
    value: "a".repeat(73),
  },
  {
    label: "37 two-byte Persian characters",
    value: "ا".repeat(37),
  },
  {
    label: "19 four-byte emoji",
    value: "😀".repeat(19),
  },
];

const validBcryptPasswordTests = bcryptPasswordFieldCases.flatMap((fieldCase) =>
  validBcryptPasswordValues.map((passwordCase) => ({
    ...fieldCase,
    ...passwordCase,
  }))
);

const invalidBcryptPasswordTests = bcryptPasswordFieldCases.flatMap(
  (fieldCase) =>
    invalidBcryptPasswordValues.map((passwordCase) => ({
      ...fieldCase,
      ...passwordCase,
    }))
);

describe("bcrypt password UTF-8 byte limit", () => {
  test.each(validBcryptPasswordTests)(
    "$field accepts $label",
    ({ schema, createInput, value }) => {
      expectValid(schema, createInput(value));
    }
  );

  test.each(invalidBcryptPasswordTests)(
    "$field rejects $label",
    ({ schema, createInput, path, value }) => {
      const result = expectInvalid(schema, createInput(value));

      expect(hasIssueAtPath(result, path)).toBe(true);
    }
  );
});

const passwordEncodingFieldCases = [
  {
    field: "registerUserSchema.password",
    path: ["password"],
    schema: registerUserSchema,
    createInput: (password) => createValidRegistration({ password }),
  },
  {
    field: "loginUserSchema.password",
    path: ["password"],
    schema: loginUserSchema,
    createInput: (password) => createValidLogin({ password }),
  },
  {
    field: "resetPasswordSchema.newPassword",
    path: ["newPassword"],
    schema: resetPasswordSchema,
    createInput: (password) =>
      createValidResetPassword({
        newPassword: password,
        confirmPassword: password,
      }),
  },
  {
    field: "resetPasswordSchema.confirmPassword",
    path: ["confirmPassword"],
    schema: resetPasswordSchema,
    createInput: (password) =>
      createValidResetPassword({ confirmPassword: password }),
  },
  {
    field: "changePasswordSchema.currentPassword",
    path: ["currentPassword"],
    schema: changePasswordSchema,
    createInput: (password) =>
      createValidChangePassword({ currentPassword: password }),
  },
  {
    field: "changePasswordSchema.newPassword",
    path: ["newPassword"],
    schema: changePasswordSchema,
    createInput: (password) =>
      createValidChangePassword({
        newPassword: password,
        confirmPassword: password,
      }),
  },
  {
    field: "changePasswordSchema.confirmPassword",
    path: ["confirmPassword"],
    schema: changePasswordSchema,
    createInput: (password) =>
      createValidChangePassword({ confirmPassword: password }),
  },
];

const invalidUtf16PasswordValues = [
  {
    label: "unpaired high surrogate at the beginning",
    value: "\uD800Password",
  },
  {
    label: "unpaired low surrogate at the beginning",
    value: "\uDC00Password",
  },
  {
    label: "unpaired high surrogate in the middle",
    value: "Pass\uD800word",
  },
  {
    label: "unpaired low surrogate in the middle",
    value: "Pass\uDC00word",
  },
  {
    label: "unpaired high surrogate at the end",
    value: "Password\uD800",
  },
  {
    label: "unpaired low surrogate at the end",
    value: "Password\uDC00",
  },
];

const invalidPasswordEncodingTests = passwordEncodingFieldCases.flatMap(
  (fieldCase) =>
    invalidUtf16PasswordValues.map((passwordCase) => ({
      ...fieldCase,
      ...passwordCase,
    }))
);

describe("password UTF-16 validation", () => {
  test.each(invalidPasswordEncodingTests)(
    "$field rejects $label",
    ({ schema, createInput, path, value }) => {
      const result = expectInvalid(schema, createInput(value));

      expect(result.error.issues).toContainEqual(
        expect.objectContaining({
          path,
          message: "رمز عبور دارای کدگذاری نامعتبر است.",
        })
      );
    }
  );
});

describe("valid UTF-16 surrogate pairs", () => {
  test("accepts a valid surrogate pair in existing passwords", () => {
    const password = "😀";

    expectValid(loginUserSchema, createValidLogin({ password }));

    expectValid(
      changePasswordSchema,
      createValidChangePassword({
        currentPassword: password,
      })
    );
  });
});

/**
 * ============================================================================
 * registerUserSchema
 * ============================================================================
 *
 * Covers:
 * - Required registration fields
 * - Username normalization and format rules
 * - Email normalization and format rules
 * - New-password length rules
 * - User title defaults and allowed values
 * - Strict object behavior
 */

describe("registerUserSchema", () => {
  test("accepts a valid registration payload", () => {
    expectValid(registerUserSchema, createValidRegistration());
  });

  // All required registration fields must be present.
  test.each(["username", "email", "password"])(
    "rejects registration without %s",
    (field) => {
      const data = createValidRegistration();

      delete data[field];

      const result = expectInvalid(registerUserSchema, data);

      expect(hasIssueAtPath(result, [field])).toBe(true);
    }
  );

  // Username must be supplied as a string.
  test("rejects a non-string username", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        username: 123,
      })
    );

    expect(hasIssueAtPath(result, ["username"])).toBe(true);
  });

  // Leading and trailing whitespace is removed before validation.
  test("trims username", () => {
    const result = expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "  Cook_123  ",
      })
    );

    expect(result.data.username).toBe("Cook_123");
  });

  // Arabic Yeh is normalized to Persian Yeh for canonical usernames.
  test("normalizes Arabic ي to Persian ی in username", () => {
    const result = expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "علي",
      })
    );

    expect(result.data.username).toBe("علی");
  });

  // Arabic Kaf is normalized to Persian Kaf for canonical usernames.
  test("normalizes Arabic ك to Persian ک in username", () => {
    const result = expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "كوك",
      })
    );

    expect(result.data.username).toBe("کوک");
  });

  // Username normalization must not force lowercase casing.
  test("preserves username case", () => {
    const result = expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "CoOk_123",
      })
    );

    expect(result.data.username).toBe("CoOk_123");
  });

  // Supported username characters include Persian/English letters, digits,
  // underscore and hyphen.
  test("accepts Persian and English letters, digits, underscores and hyphens", () => {
    expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "آشپز_Cook-123",
      })
    );
  });

  // Minimum username length is inclusive.
  test("accepts username with exactly 3 characters", () => {
    expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "abc",
      })
    );
  });

  test("rejects username shorter than 3 characters", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        username: "ab",
      })
    );

    expect(hasIssueAtPath(result, ["username"])).toBe(true);
  });

  // Maximum username length is inclusive.
  test("accepts username with exactly 30 characters", () => {
    expectValid(
      registerUserSchema,
      createValidRegistration({
        username: "a".repeat(30),
      })
    );
  });

  test("rejects username longer than 30 characters", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        username: "a".repeat(31),
      })
    );

    expect(hasIssueAtPath(result, ["username"])).toBe(true);
  });

  // Characters outside the username contract must be rejected.
  test.each([
    "Cook Master",
    "Cook@123",
    "Cook.123",
    "Cook/123",
    "Cook!123",
    "Cook#123",
  ])("rejects invalid username: %s", (username) => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({ username })
    );

    expect(hasIssueAtPath(result, ["username"])).toBe(true);
  });

  // Email is normalized by trimming and lowercasing.
  test("trims and lowercases email", () => {
    const result = expectValid(
      registerUserSchema,
      createValidRegistration({
        email: "  TEST@Example.COM  ",
      })
    );

    expect(result.data.email).toBe("test@example.com");
  });

  // Maximum email length is accepted.
  test("accepts a 254-character email", () => {
    const localPart = "a".repeat(64);
    const domain = `${"a.".repeat(93)}aaa`;
    const email = `${localPart}@${domain}`;

    expect(email.length).toBe(254);

    expectValid(registerUserSchema, createValidRegistration({ email }));
  });

  // Values above the maximum email length must be rejected.
  test("rejects a 255-character email", () => {
    const localPart = "a".repeat(64);
    const domain = `${"a.".repeat(94)}aa`;
    const email = `${localPart}@${domain}`;

    expect(email.length).toBe(255);

    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({ email })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "too_big",
        maximum: 254,
        path: ["email"],
      })
    );
  });

  // Representative malformed email formats.
  test.each([
    "invalid-email",
    "user@",
    "@example.com",
    "user.example.com",
    "user@example",
    "user name@example.com",
    "user@example..com",
    "",
  ])("rejects invalid email: %s", (email) => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({ email })
    );

    expect(hasIssueAtPath(result, ["email"])).toBe(true);
  });

  // New passwords require at least 8 characters.
  test("accepts an 8-character password", () => {
    expectValid(
      registerUserSchema,
      createValidRegistration({
        password: "12345678",
      })
    );
  });

  test("rejects password shorter than 8 characters", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        password: "1234567",
      })
    );

    expect(hasIssueAtPath(result, ["password"])).toBe(true);
  });

  // Title defaults to a regular user when it is omitted.
  test("uses USER title by default", () => {
    const result = expectValid(registerUserSchema, createValidRegistration());

    expect(result.data.title).toBe(USER_TITLES.USER);
  });

  // Every enum-defined title should be accepted.
  test.each(Object.values(USER_TITLES))("accepts valid title: %s", (title) => {
    expectValid(registerUserSchema, createValidRegistration({ title }));
  });

  test("rejects an invalid title", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        title: "INVALID_TITLE",
      })
    );

    expect(hasIssueAtPath(result, ["title"])).toBe(true);
  });

  // Registration payloads must not contain fields outside the schema contract.
  test("rejects unknown fields because the schema is strict", () => {
    const result = expectInvalid(
      registerUserSchema,
      createValidRegistration({
        unexpectedField: true,
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["unexpectedField"],
      })
    );
  });
});

/**
 * ============================================================================
 * loginUserSchema
 * ============================================================================
 *
 * Covers:
 * - Username/email identifier handling
 * - Identifier normalization
 * - Union branch boundaries
 * - Existing-password validation
 * - Strict object behavior
 */

describe("loginUserSchema", () => {
  test("accepts a username identifier", () => {
    expectValid(loginUserSchema, createValidLogin());
  });

  test.each(["identifier", "password"])("rejects login without %s", (field) => {
    const data = createValidLogin();

    delete data[field];

    const result = expectInvalid(loginUserSchema, data);

    expect(hasIssueAtPath(result, [field])).toBe(true);
  });

  test("accepts an email identifier", () => {
    expectValid(
      loginUserSchema,
      createValidLogin({
        identifier: "test@example.com",
      })
    );
  });

  // Identifier must be a string before either union branch can validate it.
  test("rejects a non-string identifier", () => {
    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({ identifier: 123 })
    );

    expect(hasIssueAtPath(result, ["identifier"])).toBe(true);
  });

  // Username branch applies trimming and canonical Arabic/Persian normalization.
  test("trims and normalizes username identifier", () => {
    const result = expectValid(
      loginUserSchema,
      createValidLogin({
        identifier: "  كوك  ",
      })
    );

    expect(result.data.identifier).toBe("کوک");
  });

  // Email branch applies trimming and lowercasing.
  test("trims and lowercases email identifier", () => {
    const result = expectValid(
      loginUserSchema,
      createValidLogin({
        identifier: "  TEST@Example.COM  ",
      })
    );

    expect(result.data.identifier).toBe("test@example.com");
  });

  test("accepts a 30-character username identifier", () => {
    expectValid(
      loginUserSchema,
      createValidLogin({
        identifier: "a".repeat(30),
      })
    );
  });

  test("rejects username identifier longer than 30 characters", () => {
    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({
        identifier: "a".repeat(31),
      })
    );

    expect(hasIssueAtPath(result, ["identifier"])).toBe(true);
  });

  test("accepts an email with 254 characters", () => {
    const localPart = "a".repeat(64);
    const domain = `${"a.".repeat(93)}aaa`;
    const email = `${localPart}@${domain}`;

    expect(email.length).toBe(254);

    expectValid(
      loginUserSchema,
      createValidLogin({
        identifier: email,
      })
    );
  });

  test("rejects an email longer than 254 characters", () => {
    const localPart = "a".repeat(64);
    const domain = `${"a.".repeat(94)}aa`;
    const email = `${localPart}@${domain}`;

    expect(email.length).toBe(255);

    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({
        identifier: email,
      })
    );

    expect(hasIssueAtPath(result, ["identifier"])).toBe(true);
  });

  // These values are invalid username identifiers after trimming/validation.
  test.each(["ab", "", "  "])(
    "rejects an invalid username identifier: %s",
    (identifier) => {
      const result = expectInvalid(
        loginUserSchema,
        createValidLogin({ identifier })
      );

      expect(hasIssueAtPath(result, ["identifier"])).toBe(true);
    }
  );

  test("rejects a malformed email identifier", () => {
    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({
        identifier: "invalid@email",
      })
    );

    expect(hasIssueAtPath(result, ["identifier"])).toBe(true);
  });

  // Existing passwords do not use the 8-character creation minimum, but must
  // remain within bcrypt's 72-byte input limit.
  test("accepts an existing password with exactly 1 character", () => {
    expectValid(
      loginUserSchema,
      createValidLogin({
        password: "a",
      })
    );
  });

  test("rejects an empty login password", () => {
    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({
        password: "",
      })
    );

    expect(hasIssueAtPath(result, ["password"])).toBe(true);
  });

  // Login payloads must not contain fields outside the schema contract.
  test("rejects unknown login fields", () => {
    const result = expectInvalid(
      loginUserSchema,
      createValidLogin({
        unexpectedField: true,
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["unexpectedField"],
      })
    );
  });
});

/**
 * ============================================================================
 * forgotPasswordSchema
 * ============================================================================
 *
 * Covers:
 * - Email normalization
 * - Shared email format validation
 * - Maximum email length
 * - Strict object behavior
 */

describe("forgotPasswordSchema", () => {
  test("accepts a valid email", () => {
    expectValid(forgotPasswordSchema, {
      email: "test@example.com",
    });
  });

  test("rejects a forgot-password request without email", () => {
    const result = expectInvalid(forgotPasswordSchema, {});

    expect(hasIssueAtPath(result, ["email"])).toBe(true);
  });

  test("trims and lowercases the email", () => {
    const result = expectValid(forgotPasswordSchema, {
      email: "  TEST@Example.COM  ",
    });

    expect(result.data.email).toBe("test@example.com");
  });

  // Representative invalid email formats.
  test.each([
    "invalid-email",
    "user@",
    "@example.com",
    "user.example.com",
    "user@example",
    "user name@example.com",
    "user@example..com",
    "",
  ])("rejects invalid email: %s", (email) => {
    const result = expectInvalid(forgotPasswordSchema, { email });

    expect(hasIssueAtPath(result, ["email"])).toBe(true);
  });

  test("rejects email longer than 254 characters", () => {
    const localPart = "a".repeat(64);
    const domain = `${"a.".repeat(94)}aa`;
    const email = `${localPart}@${domain}`;

    expect(email.length).toBe(255);

    const result = expectInvalid(forgotPasswordSchema, { email });

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "too_big",
        maximum: 254,
        path: ["email"],
      })
    );
  });

  // Forgot-password requests accept only the declared email field.
  test("rejects unknown fields", () => {
    const result = expectInvalid(forgotPasswordSchema, {
      email: "test@example.com",
      unexpectedField: true,
    });

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["unexpectedField"],
      })
    );
  });
});

/**
 * ============================================================================
 * verificationCodeSchema
 * ============================================================================
 *
 * Covers:
 * - Six-digit verification-code format
 * - Persian and Arabic-Indic digit normalization
 * - Whitespace normalization
 * - String input contract
 * - Strict object behavior
 */

describe("verificationCodeSchema", () => {
  test("accepts a six-digit ASCII code", () => {
    expectValid(verificationCodeSchema, {
      code: "123456",
    });
  });

  test("rejects a verification-code payload without code", () => {
    const result = expectInvalid(verificationCodeSchema, {});

    expect(hasIssueAtPath(result, ["code"])).toBe(true);
  });

  // Persian digits are normalized to ASCII digits before regex validation.
  test("accepts a Persian-digit verification code", () => {
    const result = expectValid(verificationCodeSchema, {
      code: "۱۲۳۴۵۶",
    });

    expect(result.data.code).toBe("123456");
  });

  // Arabic-Indic digits are normalized in the same way.
  test("accepts an Arabic-Indic digit verification code", () => {
    const result = expectValid(verificationCodeSchema, {
      code: "١٢٣٤٥٦",
    });

    expect(result.data.code).toBe("123456");
  });

  // Surrounding whitespace is removed before format validation.
  test("trims surrounding whitespace before validation", () => {
    const result = expectValid(verificationCodeSchema, {
      code: " ۱۲۳۴۵۶ ",
    });

    expect(result.data.code).toBe("123456");
  });

  // The code must contain exactly six digits after normalization.
  test.each(["12345", "1234567", "12345a", "abcdef", "12 3456", ""])(
    "rejects an invalid verification code: %s",
    (code) => {
      const result = expectInvalid(verificationCodeSchema, { code });

      expect(hasIssueAtPath(result, ["code"])).toBe(true);
    }
  );

  // Numeric input is intentionally rejected because the schema contract is a
  // string rather than a numeric verification code.
  test("rejects numeric values because the input contract is a string", () => {
    const result = expectInvalid(verificationCodeSchema, {
      code: 123456,
    });

    expect(hasIssueAtPath(result, ["code"])).toBe(true);
  });

  // Additional fields are not permitted.
  test("rejects unknown fields", () => {
    const result = expectInvalid(verificationCodeSchema, {
      code: "123456",
      email: "test@example.com",
    });

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["email"],
      })
    );
  });
});

/**
 * ============================================================================
 * emailAndVerificationCodeSchema
 * ============================================================================
 *
 * Covers:
 * - Required email and verification-code fields
 * - Email normalization
 * - Persian and Arabic-Indic digit normalization
 * - Email and verification-code validation
 * - String input contract
 * - Strict object behavior
 */

describe("emailAndVerificationCodeSchema", () => {
  const validInput = {
    email: "test@example.com",
    code: "123456",
  };

  test("accepts a valid email-verification payload", () => {
    expectValid(emailAndVerificationCodeSchema, validInput);
  });

  test.each(["email", "code"])(
    "rejects email verification without %s",
    (field) => {
      const data = { ...validInput };

      delete data[field];

      const result = expectInvalid(emailAndVerificationCodeSchema, data);

      expect(hasIssueAtPath(result, [field])).toBe(true);
    }
  );

  test("trims and lowercases email", () => {
    const result = expectValid(emailAndVerificationCodeSchema, {
      ...validInput,
      email: "  TEST@Example.COM  ",
    });

    expect(result.data.email).toBe("test@example.com");
  });

  test("normalizes Persian verification-code digits", () => {
    const result = expectValid(emailAndVerificationCodeSchema, {
      ...validInput,
      code: "۱۲۳۴۵۶",
    });

    expect(result.data.code).toBe("123456");
  });

  test("normalizes Arabic-Indic verification-code digits", () => {
    const result = expectValid(emailAndVerificationCodeSchema, {
      ...validInput,
      code: "١٢٣٤٥٦",
    });

    expect(result.data.code).toBe("123456");
  });

  test("trims email and verification code", () => {
    const result = expectValid(emailAndVerificationCodeSchema, {
      email: "  TEST@Example.COM  ",
      code: " ۱۲۳۴۵۶ ",
    });

    expect(result.data).toEqual({
      email: "test@example.com",
      code: "123456",
    });
  });

  test("rejects an invalid email", () => {
    const result = expectInvalid(emailAndVerificationCodeSchema, {
      ...validInput,
      email: "invalid-email",
    });

    expect(hasIssueAtPath(result, ["email"])).toBe(true);
  });

  test.each(["12345", "1234567", "12345a", "abcdef", "12 3456", ""])(
    "rejects an invalid verification code: %s",
    (code) => {
      const result = expectInvalid(emailAndVerificationCodeSchema, {
        ...validInput,
        code,
      });

      expect(hasIssueAtPath(result, ["code"])).toBe(true);
    }
  );

  test("rejects a non-string verification code", () => {
    const result = expectInvalid(emailAndVerificationCodeSchema, {
      ...validInput,
      code: 123456,
    });

    expect(hasIssueAtPath(result, ["code"])).toBe(true);
  });

  test("rejects unknown fields", () => {
    const result = expectInvalid(emailAndVerificationCodeSchema, {
      ...validInput,
      unexpectedField: true,
    });

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["unexpectedField"],
      })
    );
  });
});

/**
 * ============================================================================
 * resetPasswordSchema
 * ============================================================================
 *
 * Covers:
 * - New-password boundaries
 * - Confirmation-password boundaries
 * - Password matching
 * - Preservation of password whitespace
 * - Strict object behavior
 */

describe("resetPasswordSchema", () => {
  test("accepts matching passwords", () => {
    expectValid(resetPasswordSchema, createValidResetPassword());
  });

  test.each(["newPassword", "confirmPassword"])(
    "rejects password reset without %s",
    (field) => {
      const data = createValidResetPassword();

      delete data[field];

      const result = expectInvalid(resetPasswordSchema, data);

      expect(hasIssueAtPath(result, [field])).toBe(true);
    }
  );

  // Minimum new-password length is inclusive.
  test("accepts an 8-character new password", () => {
    expectValid(resetPasswordSchema, {
      newPassword: "12345678",
      confirmPassword: "12345678",
    });
  });

  test("rejects a new password shorter than 8 characters", () => {
    const result = expectInvalid(resetPasswordSchema, {
      newPassword: "1234567",
      confirmPassword: "1234567",
    });

    expect(hasIssueAtPath(result, ["newPassword"])).toBe(true);
  });

  test("rejects empty confirmPassword", () => {
    const result = expectInvalid(
      resetPasswordSchema,
      createValidResetPassword({
        confirmPassword: "",
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["confirmPassword"],
        message: "تأیید رمز عبور الزامی است.",
      })
    );
  });

  // A non-empty one-character confirmation value is valid at the field level;
  // this test should fail only because it does not match the new password.
  test("reports a mismatch, not a length error, for a 1-character confirmation", () => {
    const result = expectInvalid(resetPasswordSchema, {
      newPassword: "abcdefgh",
      confirmPassword: "a",
    });

    const confirmPasswordIssues = result.error.issues.filter(
      (issue) => issue.path.length === 1 && issue.path[0] === "confirmPassword"
    );

    expect(confirmPasswordIssues).toEqual([
      expect.objectContaining({
        path: ["confirmPassword"],
        message: "رمزهای عبور یکسان نیستند.",
      }),
    ]);
  });

  // Verify that the 128-character maximum is enforced specifically on the
  // confirmation field.
  test("rejects confirmPassword longer than 128 characters", () => {
    const result = expectInvalid(resetPasswordSchema, {
      newPassword: "NewPassword123",
      confirmPassword: "a".repeat(129),
    });

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["confirmPassword"],
          code: "too_big",
          maximum: 128,
        }),
      ])
    );
  });

  test("rejects mismatched passwords", () => {
    const result = expectInvalid(resetPasswordSchema, {
      newPassword: "NewPassword123",
      confirmPassword: "DifferentPassword123",
    });

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["confirmPassword"],
          message: "رمزهای عبور یکسان نیستند.",
        }),
      ])
    );
  });

  // Passwords are intentionally not trimmed because whitespace is part of the
  // credential value rather than presentation-only input.
  test("does not trim passwords", () => {
    const result = expectValid(resetPasswordSchema, {
      newPassword: " password123 ",
      confirmPassword: " password123 ",
    });

    expect(result.data.newPassword).toBe(" password123 ");
    expect(result.data.confirmPassword).toBe(" password123 ");
  });

  // Reset-password payloads contain only the fields declared by the schema.
  test("rejects unknown fields", () => {
    const result = expectInvalid(
      resetPasswordSchema,
      createValidResetPassword({
        resetToken: "token",
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["resetToken"],
      })
    );
  });
});

/**
 * ============================================================================
 * changePasswordSchema
 * ============================================================================
 *
 * Covers:
 * - Existing-password boundaries
 * - New-password boundaries
 * - Confirmation-password boundaries
 * - Password matching
 * - Preventing reuse of the current password
 * - Multiple simultaneous validation errors
 * - Strict object behavior
 */

describe("changePasswordSchema", () => {
  test("accepts valid password-change data", () => {
    expectValid(changePasswordSchema, createValidChangePassword());
  });

  test.each(["currentPassword", "newPassword", "confirmPassword"])(
    "rejects password change without %s",
    (field) => {
      const data = createValidChangePassword();

      delete data[field];

      const result = expectInvalid(changePasswordSchema, data);

      expect(hasIssueAtPath(result, [field])).toBe(true);
    }
  );

  // The current password has no creation minimum but must respect the byte limit.
  test("accepts a 1-character current password", () => {
    expectValid(
      changePasswordSchema,
      createValidChangePassword({
        currentPassword: "a",
      })
    );
  });

  test("rejects empty current password", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        currentPassword: "",
      })
    );

    expect(hasIssueAtPath(result, ["currentPassword"])).toBe(true);
  });

  // New passwords follow the password-creation minimum of 8 characters.
  test("rejects new password shorter than 8 characters", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        newPassword: "1234567",
        confirmPassword: "1234567",
      })
    );

    expect(hasIssueAtPath(result, ["newPassword"])).toBe(true);
  });

  test("accepts an 8-character new password", () => {
    const password = "12345678";

    expectValid(
      changePasswordSchema,
      createValidChangePassword({
        newPassword: password,
        confirmPassword: password,
      })
    );
  });

  // Verify the confirmation field's own maximum independently.
  test("rejects confirmPassword longer than 128 characters", () => {
    const result = expectInvalid(changePasswordSchema, {
      currentPassword: "CurrentPassword123",
      newPassword: "NewPassword123",
      confirmPassword: "a".repeat(129),
    });

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["confirmPassword"],
          code: "too_big",
          maximum: 128,
        }),
      ])
    );
  });

  test("rejects empty confirmPassword", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        confirmPassword: "",
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["confirmPassword"],
        message: "تأیید رمز عبور الزامی است.",
      })
    );
  });

  // A one-character confirmation fails because it does not match the new
  // password, not because the value is empty.
  test("reports a mismatch, not a length error, for a 1-character confirmation", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        newPassword: "abcdefgh",
        confirmPassword: "a",
      })
    );

    const confirmPasswordIssues = result.error.issues.filter(
      (issue) => issue.path.length === 1 && issue.path[0] === "confirmPassword"
    );

    expect(confirmPasswordIssues).toEqual([
      expect.objectContaining({
        path: ["confirmPassword"],
        message: "رمزهای عبور یکسان نیستند.",
      }),
    ]);
  });

  test("rejects mismatched new password confirmation", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        confirmPassword: "DifferentPassword123",
      })
    );

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["confirmPassword"],
          message: "رمزهای عبور یکسان نیستند.",
        }),
      ])
    );
  });

  // Reusing the current password as the new password is explicitly forbidden.
  test("rejects using the current password as the new password", () => {
    const password = "SamePassword123";

    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        currentPassword: password,
        newPassword: password,
        confirmPassword: password,
      })
    );

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["newPassword"],
          message: "رمز عبور جدید باید با رمز عبور فعلی متفاوت باشد.",
        }),
      ])
    );
  });

  // Multiple independent cross-field rules may fail for the same payload.
  test("can report both confirmation mismatch and same-as-current errors", () => {
    const result = expectInvalid(changePasswordSchema, {
      currentPassword: "SamePassword123",
      newPassword: "SamePassword123",
      confirmPassword: "DifferentPassword123",
    });

    expect(result.error.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: ["confirmPassword"],
          message: "رمزهای عبور یکسان نیستند.",
        }),
        expect.objectContaining({
          path: ["newPassword"],
          message: "رمز عبور جدید باید با رمز عبور فعلی متفاوت باشد.",
        }),
      ])
    );
  });

  // Change-password payloads must not contain fields outside the schema.
  test("rejects unknown fields", () => {
    const result = expectInvalid(
      changePasswordSchema,
      createValidChangePassword({
        verificationCode: "123456",
      })
    );

    expect(result.error.issues).toContainEqual(
      expect.objectContaining({
        code: "unrecognized_keys",
        keys: ["verificationCode"],
      })
    );
  });
});
