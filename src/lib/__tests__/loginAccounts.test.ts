import { describe, expect, it, vi } from "vitest";

import {
  createSecondaryAccount,
  parseLoginAccountsField,
  serializeLoginAccountsField,
  validateLoginAccounts,
} from "../loginAccounts";
import {
  LOGIN_ACCOUNTS_PAYLOAD_VERSION,
  PRIMARY_ACCOUNT_ID,
} from "../../types";

describe("login account helpers", () => {
  it("parses missing or empty account fields as no secondary accounts", () => {
    expect(parseLoginAccountsField()).toEqual([]);
    expect(parseLoginAccountsField(" ")).toEqual([]);
  });

  it("parses and serializes version 1 secondary accounts", () => {
    const accounts = [
      { id: "acct-1", username: "work@example.com", password: "secret-work" },
    ];

    const serialized = serializeLoginAccountsField(accounts);

    expect(serialized).toBe(JSON.stringify({ version: LOGIN_ACCOUNTS_PAYLOAD_VERSION, accounts }));
    expect(parseLoginAccountsField(serialized)).toEqual(accounts);
  });

  it("throws on malformed or unsupported account payloads instead of treating them as empty", () => {
    expect(() => parseLoginAccountsField('{"version":2,"accounts":[]}')).toThrow(
      /Unsupported Login accounts payload/,
    );
    expect(() =>
      parseLoginAccountsField(
        '{"version":1,"accounts":[{"id":"acct-1","username":"work@example.com"}]}',
      ),
    ).toThrow(/Malformed Login account entry/);
    expect(() => parseLoginAccountsField("not-json")).toThrow();
  });

  it("creates a secondary account with a stable generated id", () => {
    const randomUUID = vi
      .spyOn(globalThis.crypto, "randomUUID")
      .mockReturnValue("00000000-0000-4000-8000-000000000001");

    expect(createSecondaryAccount()).toEqual({
      id: "00000000-0000-4000-8000-000000000001",
      username: "",
      password: "",
    });

    randomUUID.mockRestore();
  });

  it("validates required primary and secondary fields by trimming only for emptiness", () => {
    expect(validateLoginAccounts({ username: "", password: "pw" }, [])).toEqual(
      expect.objectContaining({ ok: false, code: "primary_username_required" }),
    );
    expect(validateLoginAccounts({ username: "me", password: "" }, [])).toEqual(
      expect.objectContaining({ ok: false, code: "primary_password_required" }),
    );
    expect(
      validateLoginAccounts({ username: "me", password: "pw" }, [
        { id: "acct-1", username: " ", password: "pw2" },
      ]),
    ).toEqual(expect.objectContaining({ ok: false, code: "secondary_username_required" }));
    expect(
      validateLoginAccounts({ username: "me", password: "pw" }, [
        { id: "acct-1", username: "other", password: " " },
      ]),
    ).toEqual(expect.objectContaining({ ok: false, code: "secondary_password_required" }));
  });

  it("preserves duplicate usernames and trim-vs-persist values", () => {
    const accounts = [
      { id: "acct-1", username: " shared@example.com ", password: " secret-1 " },
      { id: "acct-2", username: " shared@example.com ", password: " secret-2 " },
    ];

    expect(validateLoginAccounts({ username: " me ", password: " pw " }, accounts)).toEqual({ ok: true });
    expect(parseLoginAccountsField(serializeLoginAccountsField(accounts))).toEqual(accounts);
  });

  it("rejects duplicate secondary account ids while allowing duplicate usernames", () => {
    expect(
      validateLoginAccounts({ username: "me", password: "pw" }, [
        { id: "acct-1", username: "shared@example.com", password: "secret-1" },
        { id: "acct-1", username: "shared@example.com", password: "secret-2" },
      ]),
    ).toEqual(expect.objectContaining({ ok: false, code: "secondary_id_duplicate" }));
  });

  it("returns typed validation codes for every account identity branch", () => {
    expect(
      validateLoginAccounts({ username: "me", password: "pw" }, [
        { id: " ", username: "other", password: "secret" },
      ]),
    ).toEqual(expect.objectContaining({ ok: false, code: "secondary_id_required" }));
    expect(
      validateLoginAccounts({ username: "me", password: "pw" }, [
        { id: PRIMARY_ACCOUNT_ID, username: "other", password: "secret" },
      ]),
    ).toEqual(expect.objectContaining({ ok: false, code: "secondary_id_reserved" }));
  });

  it("serializes an empty blob for last-secondary removal", () => {
    expect(serializeLoginAccountsField([])).toBe(
      JSON.stringify({ version: LOGIN_ACCOUNTS_PAYLOAD_VERSION, accounts: [] }),
    );
  });
});
