"use client";

import { useId, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { addEventGuest } from "@/lib/api";
import {
  ADD_PERSON_LEVELS,
  DEFAULT_ADD_PERSON_ACCESS,
  EVENT_CLIENT_NAME_MAX,
  addedPersonNotice,
  validateAddPerson,
  type AddPersonAccess,
} from "@/lib/event-clients";
import { useEvent } from "./EventContext";
import { useGalleryGettingReady } from "./useGalleryGettingReady";

/**
 * Add one person from the Studio side, before they ever open the gallery:
 * their name, their WhatsApp number and the level they get (Guest, Full access
 * or Client, Guest picked by default). "Send them the gallery link on
 * WhatsApp" is ticked by default; while the gallery is still getting ready the
 * backend holds that message and sends it the moment it is ready.
 *
 * `guestNote` is what a Guest of this event sees (describeGuestAccess), so the
 * Guest tile tells the truth about this gallery.
 */
export function AddPersonDialog({
  open,
  onClose,
  bookingId,
  guestNote,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  bookingId: string;
  guestNote: string;
  onAdded: () => void;
}) {
  const { toast } = useEvent();
  const { gettingReady } = useGalleryGettingReady();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [access, setAccess] = useState<AddPersonAccess>(DEFAULT_ADD_PERSON_ACCESS);
  const [notify, setNotify] = useState(true);
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameId = useId();
  const phoneId = useId();
  const notifyId = useId();
  const levelName = useId();

  // Fresh form each time it opens (adjusting state during render, not in an effect).
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setName("");
      setPhone("");
      setAccess(DEFAULT_ADD_PERSON_ACCESS);
      setNotify(true);
      setErrors({});
      setServerError(null);
    }
  }

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const check = validateAddPerson({ name, phone });
    setErrors(check.errors);
    if (!check.ok) {
      document.getElementById(check.errors.name ? nameId : phoneId)?.focus();
      return;
    }
    setBusy(true);
    setServerError(null);
    try {
      const res = await addEventGuest(bookingId, { name: check.name, phone, access, notify_guest: notify });
      toast(addedPersonNotice(check.name, access, res.invite));
      onAdded();
      onClose();
    } catch (err) {
      setServerError(err instanceof Error && err.message ? err.message : "Couldn't add them");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={busy ? () => {} : onClose}
      title="Add a person"
      subtitle="Add someone before they open the gallery, and choose what they can see."
      size="md"
      footer={
        <div className="flex items-center justify-end gap-2.5">
          <Button variant="secondary" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy}>
            {busy && <Spinner tone="inverse" />}
            {busy ? "Adding…" : "Add"}
          </Button>
        </div>
      }
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor={nameId} className="mb-1.5 block text-[13px] font-semibold text-[var(--color-brand-ink)]">
              Name
            </label>
            <input
              id={nameId}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((p) => ({ ...p, name: undefined }));
                setServerError(null);
              }}
              placeholder="Full name"
              maxLength={EVENT_CLIENT_NAME_MAX}
              disabled={busy}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${nameId}-error` : undefined}
              className={`brand-focus block h-10 w-full rounded-field border bg-[var(--color-brand-surface-raised)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)] disabled:opacity-60 ${
                errors.name ? "border-[var(--color-brand-danger)]" : "border-[var(--color-brand-control)]"
              }`}
            />
            {errors.name && (
              <p id={`${nameId}-error`} className="mt-1 text-[12px] text-[var(--color-brand-danger)]">
                {errors.name}
              </p>
            )}
          </div>
          <div className="min-w-0">
            <label htmlFor={phoneId} className="mb-1.5 block text-[13px] font-semibold text-[var(--color-brand-ink)]">
              WhatsApp number
            </label>
            <PhoneInput
              id={phoneId}
              value={phone}
              onChange={(v) => {
                setPhone(v);
                setErrors((p) => ({ ...p, phone: undefined }));
                setServerError(null);
              }}
              disabled={busy}
              invalid={!!errors.phone}
              autoComplete="off"
              aria-describedby={errors.phone ? `${phoneId}-error` : undefined}
            />
            {errors.phone && (
              <p id={`${phoneId}-error`} className="mt-1 text-[12px] text-[var(--color-brand-danger)]">
                {errors.phone}
              </p>
            )}
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-semibold text-[var(--color-brand-ink)]">Access</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {ADD_PERSON_LEVELS.map((l) => {
              const on = access === l.value;
              return (
                <label
                  key={l.value}
                  className={`flex cursor-pointer flex-col gap-0.5 rounded-field border px-3 py-2.5 transition-colors ${
                    on
                      ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]"
                      : "border-[var(--color-brand-border)] bg-white hover:border-[var(--color-brand-outline)]"
                  } ${busy ? "pointer-events-none opacity-60" : ""}`}
                >
                  <span className="flex items-center gap-2">
                    <input
                      type="radio"
                      name={levelName}
                      value={l.value}
                      checked={on}
                      onChange={() => setAccess(l.value)}
                      disabled={busy}
                      className="brand-focus h-4 w-4 shrink-0 cursor-pointer rounded-full accent-[var(--color-brand-terracotta)]"
                    />
                    <span className="text-[13px] font-bold text-[var(--color-brand-ink)]">{l.label}</span>
                  </span>
                  <span className="pl-6 text-[12px] leading-snug text-[var(--color-brand-body)]">
                    {l.value === "guest" && guestNote ? guestNote : l.note}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <label
          htmlFor={notifyId}
          className="flex min-h-11 cursor-pointer items-center gap-2.5 border-t border-[var(--color-brand-divider)] pt-3 text-[13px] font-medium text-[var(--color-brand-ink)]"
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

        {serverError && (
          <p role="alert" className="text-[12px] text-[var(--color-brand-danger)]">
            {serverError}
          </p>
        )}
        {/* Enter submits from either field. */}
        <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
