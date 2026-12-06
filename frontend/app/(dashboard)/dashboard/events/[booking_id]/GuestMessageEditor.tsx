"use client";

import { useRef, useState } from "react";
import { updateGuestMessage } from "@/lib/api";
import { getCompany, setCompany } from "@/lib/auth";
import {
  defaultGuestTemplate,
  GUEST_MESSAGE_MAX,
  LINK_TOKEN,
  leftoverNameWords,
  NAME_TOKEN,
  renderGuestMessage,
  toTemplate,
} from "@/lib/guest-invite";
import type { ShareLang } from "@/lib/share-message";

// Per studio: two studios signed in on one browser must not see each other's draft.
const draftKey = (lang: ShareLang) => `vy_guest_message_draft_${getCompany()?._id ?? ""}_${lang}`;

export function readDraft(lang: ShareLang): string | null {
  try {
    return localStorage.getItem(draftKey(lang));
  } catch {
    return null;
  }
}

function writeDraft(lang: ShareLang, text: string | null): void {
  try {
    if (text === null) localStorage.removeItem(draftKey(lang));
    else localStorage.setItem(draftKey(lang), text);
  } catch {
    /* an unsaved draft is a convenience */
  }
}

const LINK = "brand-focus h-9 rounded text-[12.5px] font-semibold disabled:opacity-50";

/**
 * Edits the Studio's invite as a template: the event's name and link are
 * placeholders, so one saved message works on every event.
 */
export function GuestMessageEditor({
  lang,
  savedTemplate,
  faceSearchOn,
  eventName,
  shareUrl,
  onClose,
}: {
  lang: ShareLang;
  savedTemplate?: string;
  faceSearchOn: boolean;
  eventName: string;
  shareUrl: string;
  onClose: () => void;
}) {
  const fallback = defaultGuestTemplate(lang, faceSearchOn);
  const [text, setTextState] = useState(() => readDraft(lang) ?? savedTemplate ?? fallback);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);

  const setText = (next: string) => {
    setTextState(next);
    writeDraft(lang, next);
  };
  const insertName = () => {
    const el = area.current;
    const start = el?.selectionStart ?? text.length;
    const end = el?.selectionEnd ?? text.length;
    setText(text.slice(0, start) + NAME_TOKEN + text.slice(end));
    el?.focus();
  };

  const template = toTemplate(text, { eventName, url: shareUrl });
  const typedNames = leftoverNameWords(template, eventName);
  const problem = typedNames.length
    ? `“${typedNames.join("”, “")}” is typed in, so every event would send it. Use ${NAME_TOKEN} instead.`
    : template && !template.includes(NAME_TOKEN)
      ? "There is no event name in this message, so every event will send the same words."
      : "";
  // A warning is read once: saving the same text again goes ahead.
  const needsConfirm = Boolean(problem) && confirmed !== template;

  async function save(next: string) {
    setBusy(true);
    setError("");
    try {
      const res = await updateGuestMessage(lang, next === fallback ? "" : next);
      setCompany(res.company);
      writeDraft(lang, null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the message");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <textarea
        ref={area}
        value={text}
        maxLength={GUEST_MESSAGE_MAX}
        onChange={(e) => setText(e.target.value)}
        rows={7}
        autoFocus
        aria-label="Message to guests"
        className="brand-focus block w-full resize-y rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3 py-2.5 font-[inherit] text-[13px] leading-relaxed text-[var(--color-brand-ink)] outline-none"
      />
      <p className="text-[12.5px] text-[var(--color-brand-muted)]">
        <code>{NAME_TOKEN}</code> becomes each event&rsquo;s name and <code>{LINK_TOKEN}</code> its gallery link.{" "}
        <button type="button" onClick={insertName} className="brand-focus rounded font-semibold text-[var(--color-brand-navy-deep)] hover:underline">
          Insert event name
        </button>
      </p>
      <div className="rounded-field bg-[var(--color-whatsapp-wall)] p-3">
        <p className="mb-1.5 text-[12px] font-semibold text-[var(--color-brand-muted)]">How another event will read</p>
        <p lang={lang} className="w-fit max-w-full whitespace-pre-wrap rounded-field rounded-tl-none bg-white px-3 py-2 text-[13px] leading-relaxed text-[var(--color-brand-ink)] [overflow-wrap:anywhere]">
          {renderGuestMessage(template, { eventName: "Asha & Vikram’s Wedding", url: "(that event’s link)" })}
        </p>
      </div>
      {problem && <p role="alert" className="text-[12.5px] text-[var(--color-brand-warning)]">{problem}</p>}
      {error && <p role="alert" className="text-[12.5px] text-[var(--color-brand-warning)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          disabled={busy || !template}
          onClick={() => (needsConfirm ? setConfirmed(template) : void save(template))}
          className="brand-focus h-9 rounded-field bg-[var(--color-brand-navy)] px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-50"
        >
          {busy ? "Saving…" : problem && !needsConfirm ? "Save anyway" : "Save for all events"}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            writeDraft(lang, null);
            onClose();
          }}
          className={`${LINK} text-[var(--color-brand-muted)]`}
        >
          Cancel
        </button>
        {savedTemplate && (
          <button type="button" disabled={busy} onClick={() => void save("")} className={`${LINK} text-[var(--color-brand-muted)]`}>
            Reset to default
          </button>
        )}
        <span className="text-[12px] text-[var(--color-brand-muted)]">Nothing changes until you save.</span>
      </div>
    </div>
  );
}
