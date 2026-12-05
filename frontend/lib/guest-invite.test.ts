import test from "node:test";
import assert from "node:assert/strict";
import { defaultGuestTemplate, guestInvite, leftoverNameWords, renderGuestMessage, toTemplate } from "./guest-invite.ts";
import { galleryInviteMessage } from "./share-message.ts";
import { previewVersion, withPreviewVersion } from "./preview-version.ts";

const event = { eventName: "Priya & Rahul’s Wedding", url: "https://g.in/event/x?v=abc" };

test("the default template renders to exactly the default message", () => {
  for (const lang of ["en", "hi"] as const) {
    assert.equal(renderGuestMessage(defaultGuestTemplate(lang, true), event), galleryInviteMessage({ ...event, faceSearchOn: true, lang }));
  }
});

test("one saved template carries each event's own name and link", () => {
  const templates = { en: "Hi from Studio! {event_name} is ready: {link}" };
  assert.equal(
    guestInvite({ templates, eventName: "Asha $& Vikram", url: "u2", faceSearchOn: true, lang: "en" }),
    "Hi from Studio! Asha $& Vikram is ready: u2",
  );
  assert.equal(guestInvite({ templates, ...event, faceSearchOn: false, lang: "hi" }), galleryInviteMessage({ ...event, faceSearchOn: false, lang: "hi" }));
});

test("a missing link is added, and a typed name or link becomes a placeholder", () => {
  assert.equal(renderGuestMessage("Photos ready", event), `Photos ready\n${event.url}`);
  assert.equal(toTemplate(`See priya & rahul’s wedding at ${event.url}`, event), "See {event_name} at {link}");
});

test("hand-typed names are reported, common words are not", () => {
  assert.deepEqual(leftoverNameWords("Dear Priya and Rahul, your wedding photos: {link}", event.eventName), ["priya", "rahul"]);
  assert.deepEqual(leftoverNameWords("{event_name} wedding photos", event.eventName), []);
});

test("the link's version follows the cover", () => {
  assert.equal(withPreviewVersion("https://g.in/event/x", undefined), "https://g.in/event/x");
  assert.notEqual(previewVersion("a.jpg"), previewVersion("b.jpg"));
  assert.notEqual(previewVersion("a.jpg", "50% 10%"), previewVersion("a.jpg", "50% 90%"));
  assert.match(withPreviewVersion("https://g.in/event/x", "a.jpg"), /\?v=[a-z0-9]+$/);
  // Pinned to the backend's value (sharePreview.service.test.js): the two must agree.
  assert.equal(previewVersion("https://media.example.test/cover.jpg", "50% 35%"), "1v43n9e");
});
