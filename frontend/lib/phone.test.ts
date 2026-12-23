import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PHONE_COUNTRIES,
  DEFAULT_PHONE_COUNTRY,
  cleanNational,
  formatPhone,
  isValidPhone,
  maskPhone,
  parsePhone,
  samePhone,
  searchPhoneCountries,
  storedPhoneDigits,
  toPhoneValue,
} from "./phone.ts";

test("every listed country stores unambiguously: dial code + shortest number is at least 11 digits", () => {
  // The backend reads a bare 10-digit stored value as an Indian mobile, so a
  // shorter full number would be misread after it is saved.
  for (const c of PHONE_COUNTRIES) {
    const shortest = c.dial.length + Math.min(...c.lengths);
    assert.ok(shortest >= 11 && c.dial.length + Math.max(...c.lengths) <= 15, `${c.name}: ${shortest}`);
    assert.equal(c.example.replace(/\s/g, "").length >= Math.min(...c.lengths), true, c.name);
  }
  assert.equal(new Set(PHONE_COUNTRIES.map((c) => c.iso)).size, PHONE_COUNTRIES.length);
});

test("India is the default and first", () => {
  assert.equal(DEFAULT_PHONE_COUNTRY.dial, "91");
  assert.equal(PHONE_COUNTRIES[0].iso, "IN");
});

test("an Indian number reads the same however it was stored", () => {
  for (const raw of ["919827388808", "+919827388808", "9827388808", "+91 98273 88808", "09827388808"]) {
    const p = parsePhone(raw);
    assert.equal(p?.country.iso, "IN", raw);
    assert.equal(p?.national, "9827388808", raw);
    assert.equal(formatPhone(raw), "+91 98273 88808", raw);
  }
});

test("foreign numbers keep their own country", () => {
  assert.equal(parsePhone("447400123456")?.country.iso, "GB");
  assert.equal(parsePhone("+971501234567")?.country.iso, "AE");
  assert.equal(formatPhone("+447400123456"), "+44 7400 123456");
  assert.equal(parsePhone("+15062345678", "CA")?.country.iso, "CA");
  assert.equal(parsePhone("+15062345678")?.country.iso, "US");
});

test("field value, validity and stored digits", () => {
  const gb = PHONE_COUNTRIES.find((c) => c.iso === "GB")!;
  assert.equal(toPhoneValue(gb, ""), "");
  assert.equal(toPhoneValue(gb, "7400123456"), "+447400123456");
  assert.equal(cleanNational("07400 123-4567", gb), "7400123456");
  assert.equal(isValidPhone("+447400123456"), true);
  assert.equal(isValidPhone("+44740012345"), false);
  assert.equal(isValidPhone("+919876543210"), true);
  assert.equal(isValidPhone("+9198765"), false);
  assert.equal(isValidPhone(""), false);
  assert.equal(storedPhoneDigits("+919876543210"), "919876543210");
  assert.equal(samePhone("919876543210", "+91 98765 43210"), true);
  assert.equal(samePhone("919876543210", "+447400123456"), false);
});

test("masking keeps the dial code", () => {
  assert.equal(maskPhone("919876543210"), "+91 98••• ••210");
  assert.equal(maskPhone("+447400123456"), "+44 74••• ••456");
});

test("search by name, ISO code or dial code", () => {
  assert.equal(searchPhoneCountries("uni")[0].iso, "AE");
  assert.equal(searchPhoneCountries("+44")[0].iso, "GB");
  assert.equal(searchPhoneCountries("44")[0].iso, "GB");
  assert.deepEqual(searchPhoneCountries("1").slice(0, 2).map((c) => c.iso), ["US", "CA"]);
  assert.equal(searchPhoneCountries("kingdom")[0].iso, "GB");
  assert.equal(searchPhoneCountries("").length, PHONE_COUNTRIES.length);
  assert.equal(searchPhoneCountries("zzz").length, 0);
});
