/**
 * The Studio's own gallery invite: one saved text per language, used on every
 * event, with placeholders where the event's name and link go.
 */
import { galleryInviteMessage } from "./share-message.ts";
import type { ShareLang } from "./share-message-i18n.ts";

export const NAME_TOKEN = "{event_name}";
export const LINK_TOKEN = "{link}";
export const GUEST_MESSAGE_MAX = 1000;

export type GuestMessageTemplates = Partial<Record<ShareLang, string>>;

export function defaultGuestTemplate(lang: ShareLang, faceSearchOn: boolean): string {
  return galleryInviteMessage({ eventName: NAME_TOKEN, url: LINK_TOKEN, faceSearchOn, lang });
}

/** The message as sent. A template without {link} still gets the link: an invite without it is useless. */
export function renderGuestMessage(template: string, { eventName, url }: { eventName: string; url: string }): string {
  const text = template.includes(LINK_TOKEN) ? template : `${template.trimEnd()}\n${LINK_TOKEN}`;
  // Functions, so a "$" in a name is not read as a replacement pattern.
  return text.split(NAME_TOKEN).join(eventName).split(LINK_TOKEN).join(url);
}

export function guestInvite({
  templates,
  eventName,
  url,
  faceSearchOn,
  lang,
}: {
  templates?: GuestMessageTemplates | null;
  eventName: string;
  url: string;
  faceSearchOn: boolean;
  lang: ShareLang;
}): string {
  const own = templates?.[lang]?.trim();
  return own ? renderGuestMessage(own, { eventName, url }) : galleryInviteMessage({ eventName, url, faceSearchOn, lang });
}

/** Typing this event's full name or link in by hand would send it on every event: swap in the placeholders. */
export function toTemplate(text: string, { eventName, url }: { eventName: string; url: string }): string {
  let out = url ? text.split(url).join(LINK_TOKEN) : text;
  const name = eventName.trim();
  if (name) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "gi"), NAME_TOKEN);
  }
  return out.trim();
}

const COMMON_WORDS = new Set(
  "and the with weds wed wedding weddings marriage engagement reception birthday party ceremony anniversary shaadi haldi mehendi mehndi sangeet ring event photos photo day night family function".split(" "),
);

/**
 * Words of THIS event's name still typed into the template (a couple's first
 * names, say). They would go out on every other event too.
 */
export function leftoverNameWords(template: string, eventName: string): string[] {
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const used = new Set(words(template.split(NAME_TOKEN).join(" ").split(LINK_TOKEN).join(" ")));
  return [...new Set(words(eventName))].filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !COMMON_WORDS.has(w) && used.has(w));
}
