"use client";

import { useId, useState } from "react";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { Tip } from "@/components/ui/Tip";
import {
  EVENT_CLIENT_NAME_MAX,
  PHONE_DIGITS,
  coupleContactsNotice,
  eventClientField,
  validateEventClients,
  type EventClientDraft,
} from "@/lib/event-clients";
import { useEvent } from "./EventContext";
import { useGalleryGettingReady } from "./useGalleryGettingReady";
import { IconPlus, IconUsers } from "./icons";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

/**
 * Add Clients' WhatsApp numbers after setup, on an event that is not a couple
 * type (a birthday, a corporate shoot, a family function). A couple event uses
 * CoupleContactsCard for its two partners instead.
 *
 * Names setup recorded without a number come first, with only the number to
 * type; then empty rows for new people, up to the event's limit (`room`). Each
 * person becomes a Client with full access and gets the same WhatsApp
 * invitation as setup, unless the box is unticked. While the gallery is still
 * getting ready, that invitation waits and goes the moment it is ready (the
 * backend holds it), and the card says so.
 */
export function EventClientsCard({
  knownNames,
  room,
  onAdded,
  compact = false,
}: {
  /** Names setup recorded without a number. */
  knownNames: string[];
  /** How many NEW people still fit on the event. */
  room: number;
  onAdded: () => void;
  /** Inside a dialog: no card chrome of its own. */
  compact?: boolean;
}) {
  const { addEventClients, toast } = useEvent();
  const { gettingReady } = useGalleryGettingReady();
  const initial = (): EventClientDraft[] => [
    ...knownNames.map((name) => ({ name, phone: "" })),
    ...(room > 0 && knownNames.length === 0 ? [{ name: "", phone: "" }] : []),
  ];
  const [drafts, setDrafts] = useState<EventClientDraft[]>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const notifyId = useId();

  const knownCount = knownNames.length;
  const newRows = drafts.length - knownCount;
  const canAddRow = newRows < room;
  const typedAnything = drafts.some((d) => d.phone.length > 0);
  const canNotify = drafts.some((d) => d.phone.length === PHONE_DIGITS);

  const patch = (i: number, next: Partial<EventClientDraft>) => {
    setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...next } : d)));
    setServerError(null);
    setErrors((prev) => {
      const key = "name" in next ? eventClientField.name(i) : eventClientField.phone(i);
      if (!(key in prev)) return prev;
      const rest = { ...prev };
      delete rest[key];
      return rest;
    });
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const result = validateEventClients(drafts);
    setErrors(result.errors);
    if (result.firstInvalid) {
      document.getElementById(result.firstInvalid)?.focus();
      return;
    }
    setBusy(true);
    setServerError(null);
    try {
      const res = await addEventClients({ contacts: result.contacts, notify_clients: notify });
      toast(coupleContactsNotice(result.contacts.map((c) => c.name), res.client_invites));
      setDrafts([]);
      onAdded();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Couldn't add the number");
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={submit} noValidate className={`flex flex-col gap-3 ${compact ? "" : "p-4"}`}>
      {drafts.map((draft, i) => (
        <ClientRow
          key={i}
          index={i}
          known={i < knownCount}
          draft={draft}
          disabled={busy}
          nameError={errors[eventClientField.name(i)]}
          phoneError={errors[eventClientField.phone(i)]}
          onChange={(next) => patch(i, next)}
        />
      ))}

      {canAddRow && (
        <button
          type="button"
          onClick={() => setDrafts((prev) => [...prev, { name: "", phone: "" }])}
          disabled={busy}
          className="brand-focus inline-flex min-h-10 items-center gap-1.5 self-start rounded text-[12.5px] font-semibold text-[var(--color-brand-terracotta)] disabled:opacity-60"
        >
          <IconPlus size={14} />
          {drafts.length === 0 ? "Add a Client" : "Add another person"}
        </button>
      )}

      {serverError && (
        <p role="alert" className="text-[12px] text-[var(--color-brand-danger)]">
          {serverError}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-[var(--color-brand-divider)] pt-3">
        {canNotify ? (
          <label
            htmlFor={notifyId}
            className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[12.5px] font-medium text-[var(--color-brand-ink)]"
          >
            <input
              id={notifyId}
              type="checkbox"
              checked={notify}
              onChange={(e) => setNotify(e.target.checked)}
              disabled={busy}
              className="brand-focus h-[18px] w-[18px] shrink-0 cursor-pointer rounded accent-[var(--color-brand-terracotta)]"
            />
            {gettingReady ? "Send them the gallery on WhatsApp when it's ready" : "Send them the gallery link on WhatsApp"}
          </label>
        ) : (
          <span className="text-[12px] text-[var(--color-brand-muted)]">They can sign in with this number.</span>
        )}
        <Button type="submit" disabled={busy || !typedAnything} className="ml-auto shrink-0">
          {busy && <Spinner tone="inverse" />}
          {busy ? "Adding…" : "Add"}
        </Button>
      </div>
    </form>
  );

  if (compact) return form;
  return (
    <section className="@container flex shrink-0 flex-col overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-white">
      <div className="flex items-center gap-3 border-b border-[var(--color-brand-divider)] px-4 py-4">
        <span
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-field"
          style={{ background: "var(--color-brand-terracotta-soft)", color: "var(--color-brand-terracotta)" }}
        >
          <IconUsers size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-[15px] font-bold tracking-tight text-[var(--color-brand-ink)]">
            {"Add your Clients' WhatsApp"}
            <Tip text="A number added here makes that person a Client: they sign in with it and see the full gallery. If they already signed in with this number, their existing Guest entry becomes a Client." />
          </h3>
          <p className="mt-0.5 text-[13px] text-[var(--color-brand-body)]">
            The people this event is for. They become Clients with full access.
          </p>
        </div>
      </div>
      {form}
    </section>
  );
}

/** One person: a recorded name with its number to type, or a name and a number. */
function ClientRow({
  index,
  known,
  draft,
  disabled,
  nameError,
  phoneError,
  onChange,
}: {
  index: number;
  known: boolean;
  draft: EventClientDraft;
  disabled: boolean;
  nameError?: string;
  phoneError?: string;
  onChange: (next: Partial<EventClientDraft>) => void;
}) {
  const nameId = eventClientField.name(index);
  const phoneId = eventClientField.phone(index);
  return (
    <div className="grid grid-cols-1 gap-x-3 gap-y-1.5 @md:grid-cols-[minmax(0,1fr)_minmax(0,220px)] @md:items-start">
      {known ? (
        <div className="min-w-0 @md:flex @md:h-10 @md:flex-col @md:justify-center">
          <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">Client</span>
          <p className="truncate text-[14px] font-semibold text-[var(--color-brand-ink)]">{draft.name}</p>
        </div>
      ) : (
        <div className="min-w-0">
          <label htmlFor={nameId} className="sr-only">
            Client name
          </label>
          <input
            id={nameId}
            type="text"
            value={draft.name}
            onChange={(e) => onChange({ name: e.target.value })}
            placeholder="Client's full name"
            maxLength={EVENT_CLIENT_NAME_MAX}
            disabled={disabled}
            autoComplete="off"
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${nameId}-error` : undefined}
            className={`brand-focus block h-10 w-full rounded-field border bg-[var(--color-brand-surface-raised)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)] disabled:opacity-60 ${
              nameError ? "border-[var(--color-brand-danger)]" : "border-[var(--color-brand-control)]"
            }`}
          />
          {nameError && (
            <p id={`${nameId}-error`} className="mt-1 text-[12px] text-[var(--color-brand-danger)]">
              {nameError}
            </p>
          )}
        </div>
      )}
      <div className="min-w-0">
        <PhoneInput
          id={phoneId}
          value={draft.phone}
          onChange={(phone) => onChange({ phone })}
          disabled={disabled}
          invalid={!!phoneError}
          autoComplete="off"
          aria-label={`${draft.name || "Client"} WhatsApp number`}
          aria-describedby={phoneError ? `${phoneId}-error` : undefined}
        />
        {phoneError && (
          <p id={`${phoneId}-error`} className="mt-1 text-[12px] text-[var(--color-brand-danger)]">
            {phoneError}
          </p>
        )}
      </div>
    </div>
  );
}
