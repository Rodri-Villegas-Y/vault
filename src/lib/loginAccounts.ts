import { LOGIN_ACCOUNTS_PAYLOAD_VERSION, PRIMARY_ACCOUNT_ID } from "../types";
import type { LoginAccountsBlob, LoginSecondaryAccount } from "../types";

export interface LoginPrimaryAccountInput {
  username: string;
  password: string;
}

export const LOGIN_ACCOUNT_VALIDATION_CODES = [
  "primary_username_required",
  "primary_password_required",
  "secondary_id_required",
  "secondary_id_reserved",
  "secondary_id_duplicate",
  "secondary_username_required",
  "secondary_password_required",
] as const;

export type LoginAccountValidationCode = typeof LOGIN_ACCOUNT_VALIDATION_CODES[number];

export type LoginAccountValidationResult =
  | { ok: true }
  | { ok: false; code: LoginAccountValidationCode };

export function parseLoginAccountsField(value?: string): LoginSecondaryAccount[] {
  if (!value?.trim()) return [];

  const parsed = JSON.parse(value) as LoginAccountsBlob;
  if (parsed.version !== LOGIN_ACCOUNTS_PAYLOAD_VERSION || !Array.isArray(parsed.accounts)) {
    throw new Error("Unsupported Login accounts payload");
  }

  for (const account of parsed.accounts) {
    if (!isLoginSecondaryAccount(account)) {
      throw new Error("Malformed Login account entry");
    }
  }

  return parsed.accounts;
}

export function serializeLoginAccountsField(accounts: LoginSecondaryAccount[]): string {
  return JSON.stringify({ version: LOGIN_ACCOUNTS_PAYLOAD_VERSION, accounts });
}

export function createSecondaryAccount(): LoginSecondaryAccount {
  return {
    id: createAccountId(),
    username: "",
    password: "",
  };
}

export function validateLoginAccounts(
  primary: LoginPrimaryAccountInput,
  secondary: LoginSecondaryAccount[],
): LoginAccountValidationResult {
  if (!primary.username.trim()) return invalidLoginAccounts("primary_username_required");
  if (!primary.password.trim()) return invalidLoginAccounts("primary_password_required");

  const seenIds = new Set<string>();
  for (const account of secondary) {
    if (!account.id.trim()) return invalidLoginAccounts("secondary_id_required");
    if (account.id === PRIMARY_ACCOUNT_ID) return invalidLoginAccounts("secondary_id_reserved");
    if (seenIds.has(account.id)) return invalidLoginAccounts("secondary_id_duplicate");
    seenIds.add(account.id);

    if (!account.username.trim()) return invalidLoginAccounts("secondary_username_required");
    if (!account.password.trim()) return invalidLoginAccounts("secondary_password_required");
  }

  return { ok: true };
}

function invalidLoginAccounts(code: LoginAccountValidationCode): LoginAccountValidationResult {
  return { ok: false, code };
}

function isLoginSecondaryAccount(value: unknown): value is LoginSecondaryAccount {
  if (!value || typeof value !== "object") return false;
  const account = value as Record<string, unknown>;
  return (
    typeof account.id === "string" &&
    typeof account.username === "string" &&
    typeof account.password === "string"
  );
}

function createAccountId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `acct-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
