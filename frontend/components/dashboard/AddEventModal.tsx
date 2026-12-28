"use client";

import { referralBonusLine } from "@/lib/checkout-summary";
import { eventNamePlaceholderFor } from "@/lib/event-type-copy";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createBooking, ApiError } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { planKindOf } from "@/lib/analytics-params";
import { isCountBasedPlan, isStorageBasedPlan, type EventExpiryChoice } from "@/lib/types";
import {
  EVENT_TYPE_CHOICES,
  EVENT_TYPE_MAX,
  OTHER_EVENT_TYPE,
  analyticsEventType,
  eventTypeError,
  isListedEventType,
  normalizeEventType,
} from "@/lib/event-type";
import {
  EVENT_CLIENTS_MAX,
  EVENT_CLIENT_NAME_MAX,
  coupleEventNamePreview,
  coupleEventNameField,
  createdEventNotice,
  createdEventNoticeKey,
  eventExpiryPreview,
  eventField,
  hasCompleteNumber,
  isCoupleEventType,
  validateEventDraft,
  type PersonDraft,
  dateInWords,
  UNFINISHED_DATE_MESSAGE,
  eventDateBounds,
  eventDateError,
} from "@/lib/event-clients";
import {
  PAID_CREATE_RETRY_MS,
  appliedCouponLine,
  continueToPayLabel,
  freeEventWorth,
  isFreeEvent,
  shouldRetryPaidCreate,
} from "@/lib/event-pay";
import { useCompany } from "@/lib/useCompany";
import { useChrome } from "./ChromeContext";
import { EventExpiryField } from "./EventExpiryField";
import { ReferralAdCard, ReferralPayNudge, useReferralStanding } from "./ReferralInvite";
import { useOneEventPurchase } from "./useOneEventPurchase";
import { useAwaitingFirstPayment, useOfferAudience } from "@/components/billing/useFirstPurchase";
import { ReferralThanks } from "@/components/billing/ReferralThanks";
import { allowsFreeFirstEvent, isRefereeOfferCode, referralOfferLabel } from "@/lib/offer-audience";
import { useUpgradeModal } from "@/components/billing/UpgradeModalProvider";
import { useSubscription } from "@/components/billing/SubscriptionProvider";
import { useCheckoutFlow } from "@/components/billing/useCheckoutFlow";
import { BillingDetailsForm } from "@/components/billing/BillingDetailsForm";
import { Modal } from "@/components/ui/Modal";
import { ChipRadioGroup } from "@/components/ui/ChipRadioGroup";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { useTip } from "@/components/ui/Tip";
import { IconCheck, IconClock, IconPlus, IconX } from "@/components/ui/icons";
import { formatInr } from "@/lib/plans";
import { FIRST_UPLOAD_VALIDITY } from "@/lib/event-validity";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

type Props = {
  open: boolean;
  onClose: () => void;
  /**
   * Opened from "Claim my free event": the same form under a celebration
   * header, with nothing else asked of the Studio (no referral cards). The
   * free event is applied when the event is created, so closing the sheet
   * leaves nothing half done.
   */
  celebrate?: boolean;
};

const FORM_ID = "add-event-form";
const EVENT_DATE_FIELD = "add-event-date";
const CUSTOM_TYPE_FIELD = "add-event-custom-type";
const TYPE_OPTIONS = EVENT_TYPE_CHOICES.map((type) => ({ value: type, label: type }));

/** Text inputs here share the +91 control's height and surface, so a name and
 *  the number beside it read as one row. */
const INPUT_CLASS =
  "brand-focus block h-11 w-full rounded-field border sm:h-10 bg-[var(--color-brand-surface-raised)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)] disabled:cursor-not-allowed disabled:opacity-60";
const LABEL_CLASS = "mb-1.5 block text-[12.5px] font-semibold text-[var(--color-brand-ink)]";
const HINT_CLASS = "text-[12px] leading-relaxed text-[var(--color-brand-muted)]";
const ERROR_CLASS = "mt-1 text-[12px] text-[var(--color-brand-danger)]";
const borderFor = (invalid: boolean) =>
  invalid ? "border-[var(--color-brand-danger)]" : "border-[var(--color-brand-border)]";

let personSeq = 0;
const newPerson = (role: PersonDraft["role"]): PersonDraft => ({ id: `p${++personSeq}`, role, name: "", phone: "" });

/**
 * "Add new event". The event TYPE is chosen first and decides what the rest of
 * the form asks:
 *
 *  - a couple type (Wedding, Pre-wedding, Engagement, Anniversary) asks for the
 *    Bride and the Groom, and the event is named from their first names;
 *  - every other type asks for an event name and its Clients;
 *  - "Other" also asks what the type is, and that text becomes the event's type.
 *
 * Anyone given a WhatsApp number becomes a Client the moment the event exists
 * and can sign in with that number; the checkbox by the Create button decides
 * only whether they are sent the link. On a storage plan the form also asks,
 * compulsorily, when the event expires.
 *
 * PAY MODE. A pay per event (or Free) studio with no events left still fills
 * the form in; its button reads "Continue to pay ₹X" and buys ONE event:
 * Razorpay opens straight away (billing details are asked for first, once, if
 * they were never saved), and when the payment lands the event is created
 * from what was typed and opened. Nothing typed is lost if the payment is
 * closed or fails. Beside the button: what referring a studio would earn.
 *
 * Every open, on either kind of plan, shows a card inviting the studio to
 * refer (free events, or extra days on a storage plan).
 *
 * The form itself lives in an inner component that is mounted only while the
 * modal is open, so every open starts from a clean form without an effect to
 * reset each field.
 */
type CreateBody = Parameters<typeof createBooking>[0];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function AddEventModal({ open, onClose, celebrate = false }: Props) {
  // The free event sheet is for a new studio only: a referred studio or a
  // customer never gets its title, wording or "Create my free event" button,
  // whatever opened this.
  const freeEventAllowed = allowsFreeFirstEvent(useOfferAudience());
  if (!open) return null;
  return <AddEventForm onClose={onClose} celebrate={celebrate && freeEventAllowed} />;
}

function AddEventForm({ onClose, celebrate }: { onClose: () => void; celebrate: boolean }) {
  const router = useRouter();
  // The company's plan decides two things here: whether the expiry is asked
  // (storage plans only) and whether the name is about to become permanent
  // (pay per event). Shared via ChromeContext (single dashboard-wide fetch).
  const { dlpUsage, dlpLoading, refreshDlpUsage } = useChrome();
  const { openUpgradeModal } = useUpgradeModal();
  const { snapshot, refresh: refreshSubscription } = useSubscription();
  const company = useCompany();
  // A studio that has never paid has not "used up" anything: it is told it pays for its first event.
  const firstPurchase = useAwaitingFirstPayment();

  /** The chip that is on, "Other" included. */
  const [typeChoice, setTypeChoice] = useState<string | null>(null);
  /** What was typed under "Other". Kept when another chip is tried. */
  const [customType, setCustomType] = useState("");
  /** The type the event will be saved with. Empty while "Other" has no text. */
  const eventType = typeChoice === OTHER_EVENT_TYPE ? normalizeEventType(customType) : typeChoice;
  // The two sets of people are held SEPARATELY, so switching between a couple
  // type and another type shows the other set and switching back restores
  // what was typed. Only the visible set is ever submitted.
  const [bride, setBride] = useState(() => newPerson("bride"));
  const [groom, setGroom] = useState(() => newPerson("groom"));
  const [extras, setExtras] = useState<PersonDraft[]>([]);
  const [eventName, setEventName] = useState("");
  // A couple event's own Event name. It follows "Bride & Groom" live until the
  // Studio types in the field, and from then on it is theirs, even when they
  // later change a name above. Held apart from `eventName` (the other types'
  // field), so switching type never leaks one into the other.
  const [coupleEventNameText, setCoupleEventNameText] = useState("");
  const [coupleEventNameEdited, setCoupleEventNameEdited] = useState(false);
  const [clients, setClients] = useState<PersonDraft[]>(() => [newPerson("client")]);
  // Event date and expiry survive any switch of type.
  const [eventDate, setEventDate] = useState("");
  const [dateBounds] = useState(() => eventDateBounds());
  const [expiryChoice, setExpiryChoice] = useState<EventExpiryChoice | null>(null);
  const [expiryDate, setExpiryDate] = useState("");
  // Checked by default on every open. Kept while the checkbox is hidden, so
  // typing a number, deleting it and typing it again does not silently
  // uncheck it.
  const [notify, setNotify] = useState(true);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const typeLabelId = useId();
  const notifyId = useId();
  /** A row just added; its name field takes focus once it is on screen. */
  const focusAfterAdd = useRef<string | null>(null);

  // By the chip, not the text: the form must not change shape mid-word.
  const couple = isCoupleEventType(typeChoice);
  const people = couple ? [bride, groom, ...extras] : clients;
  const atCap = people.length >= EVENT_CLIENTS_MAX;
  const showExpiry = isStorageBasedPlan(dlpUsage?.service_type);
  const payPerEvent = isCountBasedPlan(dlpUsage?.service_type);
  const canNotify = hasCompleteNumber(people);
  const namePreview = coupleEventNamePreview(bride.name, groom.name);
  const coupleEventNameState = coupleEventNameField({ preview: namePreview, edited: coupleEventNameEdited, typed: coupleEventNameText });

  // Pay mode: no events left on a pay per event (or Free) plan, as the usage
  // meter says, or as the server said when a create was refused with 402.
  const [outOfEvents, setOutOfEvents] = useState(false);
  // Once this event is paid for it is never asked to pay again, even while
  // the usage meter still reads 0.
  const [paidFor, setPaidFor] = useState(false);
  const payMode = payPerEvent && !paidFor && (dlpUsage?.remaining === 0 || outOfEvents);
  const referral = useReferralStanding(!dlpLoading && (payPerEvent || showExpiry));
  const purchase = useOneEventPurchase(payMode && referral.loaded, referral.me?.referee_coupon_code ?? null);
  // The referral offer is named by who invited the studio, never by its code.
  const couponLabel = isRefereeOfferCode(purchase.couponCode, referral.me?.referee_coupon_code)
    ? referralOfferLabel(referral.me?.referred_by?.studio_name)
    : null;
  // Whether this studio was referred and unpaid when it opened this form: read
  // now, before a payment turns it into a customer.
  const audience = useOfferAudience();
  const [wasReferred] = useState(audience === "referred");
  const { state: flow, runCheckout, reset: resetFlow } = useCheckoutFlow();
  /** "billing": saving billing details before paying; "creating": paid, creating the event; "stuck": paid, the event is not unlocked yet. */
  const [stage, setStage] = useState<"form" | "billing" | "creating" | "stuck">("form");
  /** The validated event, kept from "Continue to pay" until it is created. */
  const pendingBody = useRef<CreateBody | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const paying = flow.phase === "processing";
  const busy = submitting || paying || stage === "creating";
  const eventOffer = payMode && referral.offer?.kind === "event_credit" ? referral.offer : null;
  // The invitation card shows on every open, on both kinds of plan: free
  // events on pay per event, extra days on a storage plan.
  const cardOffer =
    (payPerEvent && referral.offer?.kind === "event_credit") || (showExpiry && referral.offer?.kind === "validity_days")
      ? referral.offer
      : null;
  const billingStage = stage === "billing" || (flow.phase === "error" && flow.code === "BILLING_PROFILE_INCOMPLETE");

  useEffect(() => {
    const id = focusAfterAdd.current;
    if (!id) return;
    focusAfterAdd.current = null;
    document.getElementById(eventField.personName(id))?.focus();
  }, [extras.length, clients.length]);

  /** Errors clear as the field they are about is corrected. */
  const clearError = (...keys: string[]) =>
    setErrors((prev) => {
      if (!keys.some((key) => key in prev)) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });

  const patchPerson = (id: string, patch: Partial<PersonDraft>) => {
    const apply = (person: PersonDraft) => (person.id === id ? { ...person, ...patch } : person);
    if (id === bride.id) setBride(apply);
    else if (id === groom.id) setGroom(apply);
    else if (couple) setExtras((prev) => prev.map(apply));
    else setClients((prev) => prev.map(apply));
    clearError("name" in patch ? eventField.personName(id) : eventField.personPhone(id));
  };

  const addPerson = () => {
    if (atCap) return;
    const person = newPerson("client");
    focusAfterAdd.current = person.id;
    if (couple) setExtras((prev) => [...prev, person]);
    else setClients((prev) => [...prev, person]);
  };

  const removePerson = (id: string) => {
    if (couple) setExtras((prev) => prev.filter((p) => p.id !== id));
    else setClients((prev) => prev.filter((p) => p.id !== id));
    clearError(eventField.personName(id), eventField.personPhone(id));
  };

  /** Focus the first invalid field and bring it into view INSIDE the modal's
   *  scrolling body (the page itself never scrolls behind a modal). */
  const focusField = (key: string) => {
    requestAnimationFrame(() => {
      const el = document.getElementById(key);
      el?.scrollIntoView({ block: "center" });
      el?.focus({ preventScroll: true });
    });
  };

  /** "Wedding" typed under "Other" is the Wedding chip, whose form asks for the
   *  couple. Returns whether it switched. */
  function adoptListedType(): boolean {
    const typed = normalizeEventType(customType);
    if (typeChoice !== OTHER_EVENT_TYPE || !isListedEventType(typed)) return false;
    setTypeChoice(typed);
    setCustomType("");
    clearError(CUSTOM_TYPE_FIELD);
    return true;
  }

  /** The new event's page says once what happened to the WhatsApp invites, then opens. */
  function openCreated(res: Awaited<ReturnType<typeof createBooking>>) {
    // Funnel step after sign_up / free_event_claimed. The event type is one of a
    // fixed list (a typed one is reported as "Other"), the plan a fixed word, the method says whether this event was
    // bought on the spot: never the event or couple name.
    trackEvent("event_created", {
      event_type: analyticsEventType(eventType),
      plan_kind: planKindOf(dlpUsage?.service_type),
      method: pendingBody.current ? "bought" : "plan",
    });
    // The event just used one of the plan's events (or the paid one): the
    // shared usage meter (sidebar, dashboard, "N events left") is only read on
    // load, so it is re-read here or it keeps showing the old count until a
    // refresh. Owned by the dashboard layout, so it lands after this modal
    // closes.
    void Promise.all([refreshDlpUsage(), refreshSubscription()]);
    // Carried in sessionStorage rather than the URL: nothing to strip
    // afterwards, and a refresh cannot replay it.
    const notice = createdEventNotice(res.client_invites);
    if (notice) {
      try {
        sessionStorage.setItem(createdEventNoticeKey(res.booking_id), notice);
      } catch {
        /* storage unavailable: the event is created, only the toast is lost */
      }
    }
    // Canonical metadata is fetched from getBookingById on the event page; no
    // need to cache it here.
    onClose();
    // A studio's very first event opens on its upload dialog: photos are the next thing to do.
    router.push(`/dashboard/events/${res.booking_id}${res.is_first_event ? "?upload=1" : ""}`);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!typeChoice || dlpLoading || busy) return;
    setServerError(null);
    // Enter pressed in the type field itself: show the listed type's own form first.
    if (adoptListedType()) return;

    // Validation runs here, on submit, rather than by greying the button: a
    // disabled Create tells the Studio nothing about what is missing.
    const draft = validateEventDraft({
      couple,
      eventName,
      people,
      expiry: { required: showExpiry, choice: expiryChoice, date: expiryDate },
    });
    const dateInput = document.getElementById(EVENT_DATE_FIELD) as HTMLInputElement | null;
    const dateError = dateInput?.validity.badInput ? UNFINISHED_DATE_MESSAGE : eventDateError(eventDate);
    const typeError = typeChoice === OTHER_EVENT_TYPE ? eventTypeError(customType) : null;
    setErrors({
      ...draft.errors,
      ...(dateError ? { [EVENT_DATE_FIELD]: dateError } : {}),
      ...(typeError ? { [CUSTOM_TYPE_FIELD]: typeError } : {}),
    });
    if (typeError || !eventType) {
      focusField(CUSTOM_TYPE_FIELD);
      return;
    }
    if (draft.firstInvalid) {
      focusField(draft.firstInvalid);
      return;
    }
    if (dateError) {
      document.getElementById(EVENT_DATE_FIELD)?.focus();
      return;
    }

    // Event date is optional — send a numeric epoch only when set, else omit.
    const epoch = eventDate ? new Date(`${eventDate}T00:00:00`).getTime() : NaN;
    const body: CreateBody = {
      event_type: eventType,
      // A couple event sends the Event name shown in its field ("Aanya & Rohan"
      // until the Studio changes it); left empty, the backend names it from the
      // Bride and Groom. The couple's own names always travel as `clients`.
      ...(couple
        ? coupleEventNameState.send
          ? { event_name: coupleEventNameState.send }
          : {}
        : { event_name: eventName.trim() }),
      ...(Number.isFinite(epoch) ? { event_date: epoch } : {}),
      clients: draft.clients,
      ...(showExpiry && expiryChoice
        ? { event_expiry: expiryChoice === "custom" ? { choice: expiryChoice, date: expiryDate } : { choice: expiryChoice } }
        : {}),
      notify_clients: notify,
    };

    if (payMode) {
      pendingBody.current = body;
      startPayment();
      return;
    }

    setSubmitting(true);
    try {
      openCreated(await createBooking(body));
    } catch (err) {
      setSubmitting(false);
      if (err instanceof ApiError && err.status === 402) {
        if (payPerEvent) {
          // The meter was behind: the last event is gone. Stay here, with
          // everything typed, and pay for this one.
          setOutOfEvents(true);
          void refreshDlpUsage();
          setServerError(
            firstPurchase
              ? "Pay for this event and it's created right away."
              : "You've used all your events. Pay for this one and it's created right away.",
          );
          return;
        }
        onClose();
        openUpgradeModal({ preset: "event" });
        return;
      }
      setServerError(err instanceof Error ? err.message : "Could not create event");
    }
  }

  /** "Continue to pay": Razorpay for one event, straight away (no Razorpay at ₹0: the server grants it). */
  function startPayment() {
    if (purchase.blockedReason) {
      setServerError(purchase.blockedReason);
      return;
    }
    if (purchase.needsBilling) {
      resetFlow();
      setStage("billing");
      return;
    }
    if (!purchase.serviceId) return;
    runCheckout({
      serviceId: purchase.serviceId,
      quantity: 1,
      couponCode: purchase.couponCode,
      purpose: "event_topup",
      description: "1 event",
      before: snapshot,
      currentPlanName: snapshot?.service?.name || "your current plan",
      prefill: company ? { name: company.name, email: company.business_email, contact: company.whatsapp_number } : undefined,
      onCouponRejected: purchase.dropCoupon,
      onPaid: () => void createPaidEvent(),
    });
  }

  function handleBillingSaved() {
    purchase.markBillingSaved();
    resetFlow();
    setStage("form");
    // Saved for good: straight on to Razorpay.
    if (purchase.serviceId) {
      runCheckout({
        serviceId: purchase.serviceId,
        quantity: 1,
        couponCode: purchase.couponCode,
        purpose: "event_topup",
        description: "1 event",
        before: snapshot,
        currentPlanName: snapshot?.service?.name || "your current plan",
        prefill: company ? { name: company.name, email: company.business_email, contact: company.whatsapp_number } : undefined,
        onCouponRejected: purchase.dropCoupon,
        onPaid: () => void createPaidEvent(),
      });
    }
  }

  /**
   * Paid: create the event from what was typed. Razorpay's webhook grants the
   * event a few seconds after the browser hears of the payment, so a 402 is
   * retried for a while before saying it is taking longer.
   */
  async function createPaidEvent() {
    const body = pendingBody.current;
    if (!body) return;
    setPaidFor(true);
    setStage("creating");
    setServerError(null);
    for (let attempt = 1; mounted.current; attempt += 1) {
      try {
        const res = await createBooking(body);
        if (mounted.current) openCreated(res);
        else void Promise.all([refreshDlpUsage(), refreshSubscription()]);
        return;
      } catch (err) {
        const status = err instanceof ApiError ? err.status : null;
        if (shouldRetryPaidCreate(status, attempt)) {
          await sleep(PAID_CREATE_RETRY_MS);
          continue;
        }
        if (!mounted.current) return;
        void Promise.all([refreshDlpUsage(), refreshSubscription()]);
        if (status === 402) {
          setStage("stuck");
          return;
        }
        // Paid, but the event itself was refused (a detail the server would
        // not accept): back to the form, with the event now paid for.
        setOutOfEvents(false);
        resetFlow();
        setStage("form");
        setServerError(
          `${err instanceof Error ? err.message : "Could not create the event"}. Your payment went through, so fix this and create it.`,
        );
        return;
      }
    }
  }

  const personRow = (person: PersonDraft, opts: { label?: string; required?: boolean; removable?: boolean; what: string }) => (
    <PersonRow
      key={person.id}
      person={person}
      label={opts.label}
      required={opts.required}
      what={opts.what}
      disabled={busy}
      nameError={errors[eventField.personName(person.id)]}
      phoneError={errors[eventField.personPhone(person.id)]}
      onChange={(patch) => patchPerson(person.id, patch)}
      onRemove={opts.removable ? () => removePerson(person.id) : undefined}
    />
  );

  const notifyCheckbox = canNotify ? (
    /* Shown only once somebody has a complete number: with none there is
       nobody to inform, and the control would be noise. A real checkbox with
       a real label, so the whole 44px row is the tap target. */
    <label
      htmlFor={notifyId}
      className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[var(--color-brand-ink)]"
    >
      <input
        id={notifyId}
        type="checkbox"
        checked={notify}
        onChange={(e) => setNotify(e.target.checked)}
        disabled={busy}
        className="brand-focus h-[18px] w-[18px] shrink-0 cursor-pointer rounded accent-[var(--color-brand-terracotta)]"
      />
      Send them the gallery link on WhatsApp
    </label>
  ) : null;

  const worth = freeEventWorth({ celebrate: payMode && celebrate, total: purchase.total, listPrice: purchase.listPrice });
  const actionLabel = paying ? (
    <>
      <Spinner tone="inverse" />
      {isFreeEvent(purchase.total) ? "Creating…" : "Opening payment…"}
    </>
  ) : submitting ? (
    <>
      <Spinner tone="inverse" />
      Creating…
    </>
  ) : payMode && celebrate && (purchase.total == null || isFreeEvent(purchase.total)) ? (
    // The free event sheet never says "pay" while the price is still being
    // worked out. Once it is, the price the offer covers is struck through:
    // these Studios never see a pricing page, and it is what the next event costs.
    <>
      Create my free event
      {worth && (
        <s className="font-medium text-white/75">
          <span className="sr-only">Usual price </span>
          {worth}
        </s>
      )}
    </>
  ) : payMode ? (
    continueToPayLabel(purchase.total)
  ) : (
    "Create event"
  );

  const buttons = (
    // Phones: two full-width thumb-sized buttons, the primary one wider.
    <div className="flex shrink-0 items-center gap-2.5 sm:justify-end">
      <Button
        variant="secondary"
        size="touch"
        onClick={onClose}
        disabled={busy}
        // With a price on the main button, Cancel takes only its own width, so that label stays on one line.
        className={`${worth ? "flex-none" : "flex-1"} sm:h-10 sm:flex-none`}
      >
        Cancel
      </Button>
      {/* Enabled as soon as a type is chosen (and the plan, and in pay mode the
          price, are known); everything else is checked on submit. In the
          footer, outside the form element, hence the `form` attribute. */}
      <Button size="touch"
        type="submit"
        form={FORM_ID}
        disabled={!typeChoice || dlpLoading || busy || (payMode && !purchase.settled)}
        className="flex-[2] sm:h-10 sm:flex-none"
      >
        {actionLabel}
      </Button>
    </div>
  );

  // Pay mode puts the referral invitation beside the buttons, so the WhatsApp
  // checkbox moves to its own row above them.
  const footer = billingStage || stage !== "form" ? undefined : payMode ? (
    <div className="flex flex-col gap-2">
      {notifyCheckbox}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {eventOffer && !celebrate ? <ReferralPayNudge offer={eventOffer} onNavigate={onClose} /> : <span aria-hidden className="hidden sm:block" />}
        {buttons}
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      {notifyCheckbox ?? <span aria-hidden className="hidden sm:block" />}
      {buttons}
    </div>
  );

  return (
    <Modal
      open
      onClose={busy ? () => {} : billingStage ? () => { resetFlow(); setStage("form"); } : onClose}
      title={billingStage ? "Billing details" : celebrate ? "Create your first free event" : "Add new event"}
      subtitle={
        celebrate && !billingStage
          ? "Pick the event type, add the couple's or client's name, and create it. That's all."
          : billingStage
          ? "Needed once, for your GST invoice. Then you go straight to payment."
          : payMode
            ? isFreeEvent(purchase.total)
              ? "This one is on us. Fill this in and your event is created right away."
              : firstPurchase
                ? "Pick the event type, fill in the details, and pay for just this one event. It's created the moment your payment goes through."
                : "You've used all your events. Fill this in and pay for this one event: it's created the moment your payment goes through."
            : "Create a page for this booking. You can upload photos and share the link in the next step."
      }
      // "lg", not "md": eight type chips in four columns need about 120px a
      // chip once one is selected (its tick adds width), and the footer has to
      // hold the WhatsApp checkbox and both buttons on one row. At "md" (456px
      // of content) the longest chips overflowed and the footer wrapped.
      size="lg"
      footer={footer}
    >
      {billingStage ? (
        <BillingDetailsForm
          studioAddress={company?.address}
          studioName={company?.name}
          gmbSkipped={company?.gmb_skipped}
          submitLabel="Save and continue to pay"
          onSaved={handleBillingSaved}
          onCancel={() => {
            resetFlow();
            setStage("form");
          }}
        />
      ) : stage === "creating" ? (
        <PaidStatus
          title="Payment received. Creating your event…"
          body="This takes a few seconds. Don't close this window."
          spinner
          extra={<ReferralThanks wasReferred={wasReferred} />}
        />
      ) : stage === "stuck" ? (
        <PaidStatus
          title="Payment received."
          body="Your event is taking a little longer than usual to unlock. Your details are saved: try again in a moment."
          actions={
            <>
              <Button
                type="button"
                onClick={() => void createPaidEvent()}
              >
                Try again
              </Button>
              <Button variant="secondary"
                type="button"
                onClick={onClose}
              >
                Close
              </Button>
            </>
          }
        />
      ) : (
      <form id={FORM_ID} onSubmit={submit} noValidate className="flex flex-col gap-5">
        {celebrate && <FreeEventHero />}
        {/* 1 · Event type. Chosen first; nothing else shows until it is. */}
        <div>
          <span id={typeLabelId} className={LABEL_CLASS}>
            Event type <span className="ml-0.5 text-[var(--color-brand-terracotta)]">*</span>
          </span>
          <ChipRadioGroup
            labelledBy={typeLabelId}
            options={TYPE_OPTIONS}
            value={typeChoice}
            onChange={setTypeChoice}
            disabled={busy}
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          />
          {typeChoice === OTHER_EVENT_TYPE && (
            <div className="mt-3">
              <label htmlFor={CUSTOM_TYPE_FIELD} className={LABEL_CLASS}>
                What type of event is it? <span className="ml-0.5 text-[var(--color-brand-terracotta)]">*</span>
              </label>
              <input
                id={CUSTOM_TYPE_FIELD}
                type="text"
                value={customType}
                onChange={(e) => {
                  setCustomType(e.target.value);
                  clearError(CUSTOM_TYPE_FIELD);
                }}
                onBlur={adoptListedType}
                maxLength={EVENT_TYPE_MAX}
                placeholder="e.g. Baby shower"
                disabled={busy}
                autoComplete="off"
                aria-invalid={errors[CUSTOM_TYPE_FIELD] ? true : undefined}
                aria-describedby={`${CUSTOM_TYPE_FIELD}-note`}
                className={`${INPUT_CLASS} ${borderFor(!!errors[CUSTOM_TYPE_FIELD])}`}
              />
              <p id={`${CUSTOM_TYPE_FIELD}-note`} className={errors[CUSTOM_TYPE_FIELD] ? ERROR_CLASS : `mt-1.5 ${HINT_CLASS}`}>
                {errors[CUSTOM_TYPE_FIELD] ?? "Guests see this on the gallery."}
              </p>
            </div>
          )}
        </div>

        {!typeChoice ? (
          <p className={HINT_CLASS}>Choose a type to see the rest.</p>
        ) : (
          <>
            {couple ? (
              /* 2 · A couple type: the Bride and the Groom name the event. */
              <div className="flex flex-col gap-3.5">
                {personRow(bride, { label: "Partner 1", required: true, what: "Partner 1" })}
                {personRow(groom, { label: "Partner 2", required: true, what: "Partner 2" })}
                <div>
                  <label htmlFor={eventField.eventName} className={LABEL_CLASS}>
                    Event name <span className="font-normal normal-case tracking-normal">(optional)</span>
                  </label>
                  <input
                    id={eventField.eventName}
                    type="text"
                    value={coupleEventNameState.value}
                    onChange={(e) => {
                      setCoupleEventNameText(e.target.value);
                      setCoupleEventNameEdited(true);
                    }}
                    placeholder="Partner 1 & Partner 2"
                    disabled={busy}
                    autoComplete="off"
                    aria-describedby={`${eventField.eventName}-hint`}
                    className={`${INPUT_CLASS} ${borderFor(false)}`}
                  />
                  <p id={`${eventField.eventName}-hint`} className={`mt-1.5 ${HINT_CLASS}`}>
                    Shown on your gallery and in your dashboard. It follows the couple&apos;s names until you change it.
                    {payPerEvent && " It can't be changed after you create it."}
                  </p>
                  <p className={`mt-1 ${HINT_CLASS}`}>One event is for one client and one occasion.</p>
                </div>
                {extras.length > 0 && (
                  <div className="flex flex-col gap-2.5">
                    {extras.map((person) => personRow(person, { removable: true, what: "Person" }))}
                  </div>
                )}
                {!atCap && (
                  <AddPersonButton
                    label="Add another person"
                    tip="Add a parent, sibling or planner who should also be a Client on this event."
                    onClick={addPerson}
                    disabled={busy}
                  />
                )}
              </div>
            ) : (
              /* 3 · Every other type: an event name, and its Clients. */
              <>
                <div>
                  <label htmlFor={eventField.eventName} className={LABEL_CLASS}>
                    Event name <span className="ml-0.5 text-[var(--color-brand-terracotta)]">*</span>
                  </label>
                  <input
                    id={eventField.eventName}
                    type="text"
                    value={eventName}
                    onChange={(e) => {
                      setEventName(e.target.value);
                      clearError(eventField.eventName);
                    }}
                    placeholder={eventNamePlaceholderFor(typeChoice)}
                    disabled={busy}
                    autoComplete="off"
                    aria-invalid={errors[eventField.eventName] ? true : undefined}
                    aria-describedby={errors[eventField.eventName] ? `${eventField.eventName}-error` : undefined}
                    className={`${INPUT_CLASS} ${borderFor(!!errors[eventField.eventName])}`}
                  />
                  {errors[eventField.eventName] && (
                    <p id={`${eventField.eventName}-error`} className={ERROR_CLASS}>
                      {errors[eventField.eventName]}
                    </p>
                  )}
                  {payPerEvent && (
                    <p className={`mt-1.5 ${HINT_CLASS}`}>The event name can&apos;t be changed after you create it.</p>
                  )}
                  <p className={`mt-1 ${HINT_CLASS}`}>One event is for one client and one occasion.</p>
                </div>
                <div className="flex flex-col gap-2.5">
                  <span className={`${LABEL_CLASS} mb-0`}>Clients</span>
                  {clients.map((person) => personRow(person, { removable: clients.length > 1, what: "Client" }))}
                  {!atCap && (
                    <AddPersonButton
                      label="Add another client"
                      tip="Add everyone who should be a Client on this event."
                      onClick={addPerson}
                      disabled={busy}
                    />
                  )}
                </div>
              </>
            )}

            {/* 4 · One line under whichever people group is showing. */}
            <p className={`-mt-2 ${HINT_CLASS}`}>
              Adding clients&apos; whatsapp contact will notify them about event activities.
            </p>

            {/* 5 · Event date. */}
            <div>
              <label htmlFor="add-event-date" className={LABEL_CLASS}>
                Event date <span className="font-medium text-[var(--color-brand-muted)]">(optional)</span>
              </label>
              <input
                id={EVENT_DATE_FIELD}
                type="date"
                value={eventDate}
                min={dateBounds.min}
                max={dateBounds.max}
                onChange={(e) => {
                  setEventDate(e.target.value);
                  clearError(EVENT_DATE_FIELD);
                }}
                onBlur={(e) => {
                  if (e.currentTarget.validity.badInput) setErrors((x) => ({ ...x, [EVENT_DATE_FIELD]: UNFINISHED_DATE_MESSAGE }));
                }}
                disabled={busy}
                aria-invalid={errors[EVENT_DATE_FIELD] ? true : undefined}
                aria-describedby={errors[EVENT_DATE_FIELD] ? `${EVENT_DATE_FIELD}-error` : undefined}
                className={`${INPUT_CLASS} ${borderFor(!!errors[EVENT_DATE_FIELD])} sm:max-w-[220px]`}
              />
              {errors[EVENT_DATE_FIELD] ? (
                <p id={`${EVENT_DATE_FIELD}-error`} className={ERROR_CLASS}>
                  {errors[EVENT_DATE_FIELD]}
                </p>
              ) : (
                dateInWords(eventDate) && (
                  <p aria-live="polite" className={`mt-1.5 ${HINT_CLASS}`}>
                    {dateInWords(eventDate)}
                  </p>
                )
              )}
            </div>

            {/* 6 · Event expiry, on storage plans only. While the plan is still
                loading the slot holds a skeleton (and Create stays disabled);
                if it failed to load the field is left out and the server's
                default, never, applies. */}
            {dlpLoading ? (
              <div aria-hidden>
                <div className="skeleton mb-2 h-4 w-28 rounded" />
                <div className="skeleton h-10 w-full rounded-field" />
              </div>
            ) : payPerEvent ? (
              /* 6 · Pay per event: when the validity runs. Starting on the first
                  upload (not today) is what lets a studio set an event up early,
                  so it is said plainly before the event is created. */
              <div className="flex gap-2.5 rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3.5 py-3">
                <IconClock size={15} className="mt-0.5 shrink-0 text-[var(--color-brand-terracotta)]" />
                <div className="text-[12.5px] leading-relaxed">
                  <p className="font-semibold text-[var(--color-brand-ink)]">{FIRST_UPLOAD_VALIDITY.title}</p>
                  <p className="mt-0.5 text-[var(--color-brand-muted)]">
                    {FIRST_UPLOAD_VALIDITY.body}
                    {!payMode && ` ${FIRST_UPLOAD_VALIDITY.usesCredit}`}
                  </p>
                </div>
              </div>
            ) : (
              showExpiry && (
                <EventExpiryField
                  required
                  choice={expiryChoice}
                  date={expiryDate}
                  onChoice={(choice) => {
                    setExpiryChoice(choice);
                    clearError(eventField.expiry, eventField.expiryDate);
                  }}
                  onDate={(date) => {
                    setExpiryDate(date);
                    clearError(eventField.expiryDate);
                  }}
                  outcome={eventExpiryPreview({ choice: expiryChoice, date: expiryDate })}
                  disabled={busy}
                  choiceError={errors[eventField.expiry]}
                  dateError={errors[eventField.expiryDate]}
                />
              )
            )}
          </>
        )}

        {/* Pay mode: what "Continue to pay" buys, in one line. */}
        {payMode && (
          <div className="rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3.5 py-2.5 text-[12.5px]">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold text-[var(--color-brand-ink)]">1 event</span>
              <span className="font-semibold text-[var(--color-brand-ink)]">
                {isFreeEvent(purchase.total)
                  ? "Free"
                  : purchase.total != null
                  ? `${formatInr(purchase.total, { paise: true })} incl. GST`
                  : purchase.settled
                    ? ""
                    : "Working out the price…"}
              </span>
            </div>
            {appliedCouponLine(purchase.couponCode, purchase.bonusEvents, purchase.total, couponLabel) && (
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[var(--color-brand-success)]">
                {appliedCouponLine(purchase.couponCode, purchase.bonusEvents, purchase.total, couponLabel)}
                <button
                  type="button"
                  onClick={purchase.dropCoupon}
                  disabled={busy}
                  className="brand-focus rounded font-medium text-[var(--color-brand-muted)] underline-offset-2 hover:underline disabled:opacity-50"
                >
                  Don&apos;t use it
                </button>
              </p>
            )}
            {referralBonusLine(purchase.referralBonusEvents) && (
              <p className="mt-1 text-[var(--color-brand-success)]">{referralBonusLine(purchase.referralBonusEvents)}</p>
            )}
          </div>
        )}

        {flow.phase === "dismissed" && (
          <p className="rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3 py-2 text-[12.5px] text-[var(--color-brand-ink)]">
            The payment wasn&apos;t completed. Everything you typed is still here, so pay whenever you&apos;re ready.
          </p>
        )}

        {/* The studio's own invitation to refer, with what it earns on its plan. */}
        {cardOffer && !celebrate && <ReferralAdCard offer={cardOffer} onNavigate={onClose} />}

        {(serverError || (flow.phase === "error" && flow.code !== "BILLING_PROFILE_INCOMPLETE")) && (
          <p
            role="alert"
            className="rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-3 py-2 text-[12.5px] text-[var(--color-brand-danger)]"
          >
            {serverError ?? (flow.phase === "error" ? flow.message : null)}
          </p>
        )}
      </form>
      )}
    </Modal>
  );
}

/** The top of the "Claim my free event" sheet: the moment, before the form. */
function FreeEventHero() {
  return (
    <div className="dash-rise relative overflow-hidden rounded-card bg-[linear-gradient(120deg,#2b140d_0%,#7a3220_55%,#c25a3a_100%)] px-4 py-4 text-white">
      <span aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-28 w-28 rounded-full bg-[radial-gradient(closest-side,rgba(255,227,163,0.55),transparent)]" />
      <p className="relative text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--color-offer-gold)]">Free event unlocked</p>
      <p className="relative mt-1 text-[15px] font-bold leading-snug">
        Face search, live delivery, the whole gallery. No payment needed.
      </p>
    </div>
  );
}

/** The Add event modal's body once the event is paid for. */
function PaidStatus({ title, body, spinner, actions, extra }: { title: string; body: string; spinner?: boolean; actions?: React.ReactNode; extra?: React.ReactNode }) {
  return (
    <div role="status" className="flex min-h-[300px] flex-col items-center justify-center gap-4 px-6 text-center">
      {spinner ? (
        <div className="relative flex h-16 w-16 items-center justify-center">
          <div className="fx-glow-pulse absolute inset-0 rounded-full bg-[var(--color-brand-terracotta-soft)]" />
          <Spinner size="xl" className="relative" />
        </div>
      ) : (
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-brand-success-soft)] text-[var(--color-brand-success)]">
          <IconCheck size={24} />
        </div>
      )}
      <h2 className="text-lg font-bold text-[var(--color-brand-ink)]">{title}</h2>
      <p className="max-w-sm text-sm text-[var(--color-brand-muted)]">{body}</p>
      {extra}
      {actions && <div className="mt-1 flex items-center gap-2.5">{actions}</div>}
    </div>
  );
}

/**
 * One person: a name and an optional WhatsApp number. Side by side from 640px
 * (the number column capped at 200px), stacked name over number below that,
 * so nothing is ever squeezed on a phone.
 */
function PersonRow({
  person,
  label,
  required,
  what,
  disabled,
  nameError,
  phoneError,
  onChange,
  onRemove,
}: {
  person: PersonDraft;
  /** The role, shown above the row ("Bride"). Rows without one are unlabelled extras. */
  label?: string;
  required?: boolean;
  /** What to call this person in the fields' accessible names. */
  what: string;
  disabled: boolean;
  nameError?: string;
  phoneError?: string;
  onChange: (patch: Partial<PersonDraft>) => void;
  onRemove?: () => void;
}) {
  const nameId = eventField.personName(person.id);
  const phoneId = eventField.personPhone(person.id);
  return (
    <div>
      {label && (
        <span className={LABEL_CLASS}>
          {label}
          {required && <span className="ml-0.5 text-[var(--color-brand-terracotta)]">*</span>}
        </span>
      )}
      <div className="flex items-start gap-2">
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,200px)]">
          <div className="min-w-0">
            <input
              id={nameId}
              type="text"
              value={person.name}
              onChange={(e) => onChange({ name: e.target.value })}
              placeholder={required ? "Full name" : "Name"}
              maxLength={EVENT_CLIENT_NAME_MAX}
              disabled={disabled}
              autoComplete="off"
              aria-label={`${what} name`}
              aria-required={required || undefined}
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? `${nameId}-error` : undefined}
              className={`${INPUT_CLASS} ${borderFor(!!nameError)}`}
            />
            {nameError && (
              <p id={`${nameId}-error`} className={ERROR_CLASS}>
                {nameError}
              </p>
            )}
          </div>
          <div className="min-w-0">
            <PhoneInput
              id={phoneId}
              value={person.phone}
              onChange={(phone) => onChange({ phone })}
              disabled={disabled}
              invalid={!!phoneError}
              autoComplete="off"
              aria-label={`${what} WhatsApp number`}
              aria-describedby={phoneError ? `${phoneId}-error` : undefined}
            />
            {phoneError && (
              <p id={`${phoneId}-error`} className={ERROR_CLASS}>
                {phoneError}
              </p>
            )}
          </div>
        </div>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            disabled={disabled}
            aria-label="Remove this person"
            className="brand-focus flex h-10 w-10 shrink-0 items-center justify-center rounded-field text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)] disabled:opacity-50"
          >
            <IconX size={16} />
          </button>
        )}
      </div>
    </div>
  );
}

/** "Add another person": a text button that explains itself on hover, focus
 *  and tap (a tap focuses it, which is what opens the tip on a touch screen). */
function AddPersonButton({
  label,
  tip,
  onClick,
  disabled,
}: {
  label: string;
  tip: string;
  onClick: () => void;
  disabled: boolean;
}) {
  const { anchorProps, tip: tipNode } = useTip<HTMLButtonElement>(tip);
  return (
    <>
      <button
        type="button"
        {...anchorProps}
        onClick={onClick}
        disabled={disabled}
        className="brand-focus inline-flex min-h-10 items-center gap-1.5 self-start rounded-field px-1 text-[13px] font-semibold text-[var(--color-brand-terracotta-deep)] hover:underline disabled:opacity-50"
      >
        <IconPlus size={14} weight="bold" />
        {label}
      </button>
      {tipNode}
    </>
  );
}
