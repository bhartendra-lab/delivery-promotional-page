"use client";

import { useState } from "react";
import { PhoneInput } from "@/components/ui/PhoneInput";
import { isValidPhone } from "@/lib/phone";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";

async function post(path: string, body: unknown) {
  const res = await fetch(`${API_BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { message?: string };
  if (!res.ok) throw new Error(data.message ?? "Something went wrong. Please try again.");
  return data;
}

/**
 * Enter the WhatsApp number or the Google / Apple email the account uses,
 * verify with a code (WhatsApp or email), confirm. The server never says
 * whether an account exists until a correct code proves who is asking.
 */
export function DeleteAccountForm() {
  const [mode, setMode] = useState<"phone" | "email">("phone");
  const [value, setValue] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"enter" | "code" | "done">("enter");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Phone mode holds the PhoneInput value ("+<dial code><number>"), which the
  // API normalizes the same way it stored the number.
  const identity = mode === "phone" ? { phone: value } : { email: value.trim() };
  const ready = mode === "phone" ? isValidPhone(value) : !!value.trim();

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await post("/app/deletion-requests", identity);
      setStep("code");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await post("/app/deletion-requests/verify", { ...identity, code });
      setStep("done");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const field = "h-12 w-full rounded-card border border-[var(--color-brand-border)] bg-white px-4 text-[16px] font-semibold text-[var(--color-brand-ink)] outline-none focus:border-[var(--color-brand-terracotta)]";
  const button = "h-12 w-full rounded-full bg-[var(--color-brand-terracotta)] text-[15px] font-bold text-white disabled:opacity-50";
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-[460px] flex-col gap-5 bg-[var(--color-brand-bg)] px-5 py-12 text-[var(--color-brand-ink)]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/vyavasth-icon.svg" alt="Vyavasth" className="h-10 w-10" />
      <h1 className="text-[26px] font-bold tracking-tight">Delete your Vyavasth account</h1>
      {step === "done" ? (
        <p className="text-[15px] leading-relaxed text-[var(--color-brand-body)]">
          Your account is being deleted. Everything below will be gone within 24 hours.
        </p>
      ) : (
        <>
          <section className="space-y-2 text-[14px] leading-relaxed text-[var(--color-brand-body)]">
            <p><b className="text-[var(--color-brand-ink)]">What we delete:</b> your app account, saved selfie and face data, the photos we matched to you, your likes, and your place in every event you joined. Events a studio added you to keep your name on their guest list, without your sign-in.</p>
            <p><b className="text-[var(--color-brand-ink)]">What we keep, and why:</b> the record that you gave and withdrew consent (legal proof), and records of WhatsApp sign-in messages (billing). Neither holds your photos or face data.</p>
            <p><b className="text-[var(--color-brand-ink)]">How long:</b> within 24 hours. You can also delete your account in the app, under Settings.</p>
          </section>
          {step === "enter" ? (
            <div className="space-y-3">
              <div className="flex gap-2" role="radiogroup">
                {(["phone", "email"] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => { setMode(m); setValue(""); }}
                    className={`h-10 flex-1 rounded-full border text-[14px] font-bold ${mode === m ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]" : "border-[var(--color-brand-border)]"}`}>
                    {m === "phone" ? "WhatsApp number" : "Google / Apple email"}
                  </button>
                ))}
              </div>
              {mode === "phone" ? (
                <PhoneInput value={value} onChange={setValue} size="lg" aria-label="WhatsApp number" />
              ) : (
                <input className={field} value={value} onChange={(e) => setValue(e.target.value)} inputMode="email"
                  placeholder="you@example.com" aria-label="Email" />
              )}
              <button type="button" className={button} disabled={busy || !ready} onClick={send}>{busy ? "Sending…" : "Send code"}</button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-[14px] text-[var(--color-brand-body)]">If an account matches, we sent a 6-digit code {mode === "phone" ? "on WhatsApp" : "by email"}.</p>
              <input className={`${field} font-mono tracking-[0.3em]`} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Code" />
              <button type="button" className={button} disabled={busy || code.length !== 6} onClick={confirm}>{busy ? "Deleting…" : "Delete my account"}</button>
            </div>
          )}
          {error && <p className="text-[14px] font-bold text-[var(--color-brand-danger)]" role="alert">{error}</p>}
          <section className="space-y-2 border-t border-[var(--color-brand-border)] pt-5 text-[14px] leading-relaxed text-[var(--color-brand-body)]">
            <h2 className="text-[18px] font-bold text-[var(--color-brand-ink)]">Delete only some of your Vyavasth data</h2>
            <p>You don&rsquo;t have to delete your account to delete your face data.</p>
            <p><b className="text-[var(--color-brand-ink)]">In the app:</b> open Settings and tap <b>Delete my face data</b>. We delete your saved selfie and face template and everything made from it, including the list of which photos matched you, within 24 hours. The studio&rsquo;s photos themselves are never deleted. Your account, your events and your likes stay, and you can scan your face again later. We keep the record that you gave and withdrew consent (legal proof), which holds no photos or face data.</p>
            <p><b className="text-[var(--color-brand-ink)]">Without the app:</b> email <a href="mailto:support@vyavasth.in" className="font-bold text-[var(--color-brand-terracotta)] underline">support@vyavasth.in</a> from the address on your account, or write from the WhatsApp number you signed in with, and ask us to delete your face data. We confirm it is you, then delete it as above.</p>
            <p><b className="text-[var(--color-brand-ink)]">Leaving an event:</b> in the app, open the event&rsquo;s menu on My events and tap <b>Remove from my events</b>. That takes the event off your account only; it deletes no photos and no face data. To delete your face data, use one of the options above.</p>
          </section>
        </>
      )}
    </main>
  );
}
