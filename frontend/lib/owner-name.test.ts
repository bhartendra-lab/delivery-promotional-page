import { test } from "node:test";
import assert from "node:assert/strict";
import { ownerNameOf } from "./owner-name.ts";

test("the sign-up placeholder is shown as blank, a real name as it is", () => {
  assert.deepEqual(ownerNameOf({ first_name: "New", last_name: "Studio" }), { first: "", last: "" });
  assert.deepEqual(ownerNameOf({ first_name: " Anjali ", last_name: "Rao" }), { first: "Anjali", last: "Rao" });
  assert.deepEqual(ownerNameOf({ first_name: "New" }), { first: "New", last: "" });
  assert.deepEqual(ownerNameOf(null), { first: "", last: "" });
});
