import { test } from "node:test";
import assert from "node:assert/strict";
import { missingStudioDetails, STUDIO_DETAILS_MESSAGES, type StudioDetailsAnswers } from "./studio-details-check.ts";

const full: StudioDetailsAnswers = {
  studioName: "Radiant Studios",
  needsNumber: true,
  phone: "+919876543210",
  city: "Bhopal",
  stateRequired: false,
  stateCode: "",
};

test("nothing is missing when every required answer is there", () => {
  assert.deepEqual(missingStudioDetails(full), []);
});

test("an empty step lists its fields top to bottom, so the first one takes the focus", () => {
  assert.deepEqual(
    missingStudioDetails({ ...full, studioName: "", phone: "", city: "", stateRequired: true }),
    ["studioName", "phone", "city", "state"],
  );
});

test("spaces are not an answer", () => {
  assert.deepEqual(missingStudioDetails({ ...full, studioName: "  ", city: " " }), ["studioName", "city"]);
});

test("the number must be complete, and is asked only when it is needed", () => {
  assert.deepEqual(missingStudioDetails({ ...full, phone: "+9198765" }), ["phone"]);
  assert.deepEqual(missingStudioDetails({ ...full, phone: "", needsNumber: false }), []);
});

test("the state is missing only while it is required", () => {
  assert.deepEqual(missingStudioDetails({ ...full, stateRequired: true }), ["state"]);
  assert.deepEqual(missingStudioDetails({ ...full, stateRequired: true, stateCode: "23" }), []);
});

test("the messages say what to do", () => {
  assert.deepEqual(STUDIO_DETAILS_MESSAGES, {
    studioName: "Enter your studio name.",
    phone: "Enter your full WhatsApp number.",
    city: "Enter your city.",
    state: "Choose your state.",
  });
});
