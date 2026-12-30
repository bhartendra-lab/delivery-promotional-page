"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { CustomFolder, GuestMediaItem, GuestSession } from "@/lib/types";
import type { FriendFinderBlock } from "@/lib/friend-finder/types";
import type { GroupCursor, GroupFeed } from "@/lib/friend-finder/feed";
import type { FaceFilterScope } from "@/lib/face-filter/types";
import { useFaceFilter } from "./faces/useFaceFilter";
import { normalizeDeliveryPreferences } from "@/lib/delivery-preferences";
import { resolveWelcomeBand } from "@/lib/welcome-band";
import { resolveSocialVisitGate, type SocialPlatformKey } from "@/lib/social-platforms";
import { resolveGoogleReviewUrl } from "@/lib/google-review";
import { SIGNAL } from "@/lib/client-theme";
import { foundLabel, newPhotoCount, parsePhotoScan, SCAN_CHECK_MS, shouldSearchAgain, withPhotoScan, type PhotoScan } from "@/lib/photo-scan";
import { type DownloadSessionOutcome, type DownloadSessionType, catchGuestBehavior, GuestAuthError, getArchiveDownloadUrls, getGuestMedia, getGuestSession, likePhoto, finishDownloadSession, recordDownloadSession, recordSocialVisit, removeGuestFaceData, saveIntake, searchSelfie, unlikePhoto } from "@/lib/guest-api";
import { clearCachedMediaIds, getCachedMediaIds, setCachedMediaIds } from "@/lib/guest-auth";
import { guestPhotoUrl, PROFILE_FACE_RECHECK_MS, profileFaceServed } from "@/lib/profile-face";
import { failedPhotoUrl, nameFromUrl, shareImage } from "@/lib/media-actions";
import { poweredByUrl } from "@/lib/powered-by";
import { useDownloadFlow } from "@/lib/download/useDownloadFlow";
import { useSinglePhotoDownload } from "@/lib/download/useSinglePhotoDownload";
import { describeError, type DownloadFailure } from "@/lib/download/failure";
import { createSessionTracker } from "@/lib/download/session-tracker";
import { reportDownloadFailure } from "@/lib/download/report-failure";
import { QualityChoiceSheet } from "@/components/event/download/QualityChoiceSheet";
import { SavePhotoSheet } from "@/components/event/download/SavePhotoSheet";
import type { PlanSource } from "@/lib/download/plan";
import type { ArchiveUrlResolver } from "@/lib/download/engines";
import { DownloadPlanModal } from "@/components/event/download/DownloadPlanModal";
import { useEventTheme } from "../EventThemeContext";
import { usePolicy } from "../policy/PolicyContext";
import { PhotoViewer } from "./lounge/PhotoViewer";
import { ReelViewer } from "./lounge/ReelViewer";
import { useViewerHistory } from "./lounge/useViewerHistory";
import { PasscodeSheet } from "./lounge/PasscodeSheet";
import { ProfileSheet } from "./lounge/ProfileSheet";
import { IntakeSheet } from "./lounge/IntakeSheet";
import { intakeNeeds, likeWaitsForName, type IntakeAnswer } from "@/lib/guest-intake";
import { VisitGateSheet } from "./lounge/VisitGateSheet";
import { TopBar } from "./lounge/TopBar";
import { CoverMasthead } from "./lounge/CoverMasthead";
import { DesktopCover } from "./lounge/DesktopCover";
import { MobileTopBar } from "./lounge/MobileTopBar";
import { ReviewNudge, OutroBand, type NudgeReason } from "./lounge/ReviewNudge";
import { GalleryGrid, GallerySkeleton } from "./gallery/GalleryGrid";
import { StickyControlRow } from "./gallery/StickyControlRow";
import { ALL, UnlockAwareSwitcher, FolderPillsRow, ActionsCluster, SelectAllToggle, type GalleryTab } from "./gallery/GalleryControls";
import { Collapse, useScrollCollapse } from "./gallery/Collapse";
import { IconHeart, IconGrid, IconHome, IconLock, IconScanFace } from "@/components/ui/icons";
import type { CollectionsBlock } from "@/lib/collections/types";
import { attributionLine, bulkLikeMode, capabilities, studioLabel } from "@/lib/collections/logic";
import { TOUR_CHROME, tourLang } from "@/lib/client-tour";
import { useDeviceLang } from "@/lib/guest-language-store";
import { ClientTour } from "../tour/ClientTour";
import { useCollections } from "./collections/useCollections";
import { useCuratorActions, type BulkTarget, type ToastAction } from "./collections/useCuratorActions";
import { CuratorSelectionBar } from "./collections/CuratorSelectionBar";
import type { WorkspaceEntry } from "./collections/SelectionWorkspace";

/*
 * "Find my people" is RETIRED, shallowly: nothing of it is rendered or even
 * imported here any more, whatever the session says, and its files stay in
 * ./friends/ so parts can come back. The face filter (below) replaced it.
 * What is left in this screen is the generic half of its plumbing: the feed
 * paging (`feedView`/`activeFeed`) that the face filter now drives, and the
 * My People branches that `showPeopleTab` (always false) keeps unreachable.
 */

/**
 * The face filter bar, behind a dynamic import (as the friends surface was):
 * it renders only on a gallery whose backend has the face filter switched on
 * and whose viewer has chips, so every other gallery ships exactly the
 * JavaScript it always did.
 */
const FaceFilterBar = dynamic(
  () => import("./faces/FaceFilterBar").then((m) => m.FaceFilterBar),
  { ssr: false },
);

/**
 * The curator's screens (collections), dynamically imported for the same
 * reason: they render only for a Client or an editor while the server's
 * COLLECTIONS_ENABLED is on, so every other guest's gallery ships exactly the
 * JavaScript it always did.
 */
const SelectionWorkspace = dynamic(() => import("./collections/SelectionWorkspace").then((m) => m.SelectionWorkspace), { ssr: false });
const ReviewSendSheet = dynamic(() => import("./collections/ReviewSendSheet").then((m) => m.ReviewSendSheet), { ssr: false });
const GuestControlSheet = dynamic(() => import("./collections/GuestControlSheet").then((m) => m.GuestControlSheet), { ssr: false });

const PAGE = 60;
/**
 * The custom folder a photo should be filed under when downloading. A photo can
 * belong to several folders (membership is an array); the first one the folder
 * registry knows about wins, and a photo in none goes to the root. Read from the
 * MEDIA DOCUMENT rather than from whatever folder view happened to be open,
 * because a selection can span folders — the `directory` engine mirrors this as
 * a subdirectory, which is what stops two DSC_4821.jpg from colliding.
 */
function folderNameOf(m: GuestMediaItem, folders: CustomFolder[]): string {
  for (const id of m.custom_folder_ids ?? []) {
    const name = folders.find((f) => f._id === id)?.name?.trim();
    if (name) return name;
  }
  return "";
}
/** How much of the phone's scroll container the bottom nav covers. A photo
 *  revealed on closing the viewer is placed clear of it. */
const MOBILE_NAV_CLEARANCE = 96;
/** Guests who like this many photos in-session get the "loving the gallery?" nudge. */
const LIKE_NUDGE_THRESHOLD = 3;
/** Breathing room after the gallery first paints before the gentle load nudge. */
const LOAD_NUDGE_DELAY_MS = 6000;
/** Above this many photos a selection is worth a word of warning about how long
 *  the download runs — but never a confirm dialog, since the toast already
 *  streams per-photo progress. */
const LARGE_SELECTION = 300;
/** Upper bound on one attempt to record the required visit. Continue waits on
 *  this at most twice (the click's attempt, then one retry), and then lets the
 *  Guest in regardless — see submitIntake. */
const VISIT_RECORD_TIMEOUT_MS = 6000;

/** How often a returning tab may re-check this Guest's access. The check is one
 *  small authenticated read, but focus and visibilitychange both fire on a
 *  single alt-tab and a Guest can flick between tabs all afternoon, so it is
 *  throttled rather than run on every event. Thirty seconds is well inside the
 *  time it takes a Studio to click the button and tell someone to look. */
const ACCESS_RECHECK_MIN_INTERVAL_MS = 30_000;

/** The scan notice is repeated at the end of a list longer than this. A shorter
 *  one shows it at the top on the same screen. */
const END_NOTICE_MIN_PHOTOS = 12;

/** What the grid is currently showing, in the shape `getGuestMedia` and the
 *  ZIP paginator both take. Never carries `skip`/`limit` — it describes the
 *  view, not a page of it. */
type MediaScope = { mine?: boolean; onlyLiked?: boolean; customFolderId?: string; faceFilter?: boolean };
/** The view a first page answered: its base (tab, Liked, folder) and, for a
 *  feed, the feed's key. */
type ItemsView = { base: string; feed: string | null };

/** Same match set? Positional compare — the backend returns a stable order, and
 *  a false negative only costs one extra page fetch. */
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The authenticated guest experience. Desktop: a slim sticky top bar + ONE
 * continuous scroll (editorial cover → welcome band → sectioned grid).
 * Mobile: bottom nav switching between separate Home and Gallery tabs. Same
 * data/logic underneath either way — likes, select/download/zip, the
 * PhotoViewer lightbox, folders, host/guest gating, passcode unlock, the
 * policy overlay, infinite scroll, toasts.
 */
export function LoungeGallery({
  session,
  onSessionChange,
  friendFinder,
  onFriendFinderChange,
  onReauth,
  onRescan,
  onSignOut,
  collections,
  onCollectionsChange,
}: {
  session: GuestSession;
  onSessionChange: (patch: Partial<GuestSession>) => void;
  /** "Find my people" as the session reports it, or null when the
   *  backend's global switch is off. Nothing renders unless `enabled` is true. */
  friendFinder: FriendFinderBlock | null;
  onFriendFinderChange: (patch: Partial<FriendFinderBlock>) => void;
  onReauth: () => void;
  onRescan: () => void;
  onSignOut: () => void;
  /** The collections switch as the session reports it, or null while the
   *  server's COLLECTIONS_ENABLED is off. Nothing curator-shaped renders
   *  without it. */
  collections: CollectionsBlock | null;
  onCollectionsChange: (block: CollectionsBlock | null) => void;
}) {
  const { theme: t, event, uniqueIdentifier } = useEventTheme();
  const bookingId = event.booking_id;
  const branding = event.include_company_branding === true;
  const unlocked = session.guest_type === "host";
  const hasStudio = branding && !!event.company_name;

  // "Tell us about you" sheet — raised over the Lounge for whichever of these
  // the guest hasn't answered yet. EventFlow raises the same sheet over the
  // selfie step, so this one is for a Guest who came straight here; a
  // returning guest who already has them all never sees either.
  const intakeTeams = event.guest_types ?? [];
  const { needsName, needsTeam, show: showIntakeSheet } = intakeNeeds(session, intakeTeams);
  /** A like tapped before the Guest gave their name: held here, applied once
   *  the name prompt is answered (see toggleLike and submitIntake). */
  const pendingLikeRef = useRef<{ item: GuestMediaItem; extraBump?: (delta: number) => void } | null>(null);

  // Only ONE shell is mounted at a time (not two CSS-toggled trees): a hidden
  // `display:none` GalleryGrid measures 0 width and would render nothing, and
  // mounting both doubles the DOM + ResizeObservers for no benefit. The parent
  // owns all data, so switching shells never re-fetches.
  const isDesktop = useIsDesktop();

  // Event-scoped studio preference. Off means no download affordance anywhere in
  // the gallery, for every guest — a passcode-unlocked host included. Note this
  // turns downloads OFF; media still lives at public R2 URLs, so it is not a
  // cryptographic block on someone who already holds a photo's URL.
  const prefs = useMemo(
    () => normalizeDeliveryPreferences(event.delivery_preferences),
    [event.delivery_preferences],
  );
  const canDownload = prefs.allow_download;

  /* ── collections: is this guest a curator? ──────────────────────────────
     A Client, or a guest a Client made an editor, while the server's switch
     is on. Everyone else gets `curator: false`, and with it no request, no
     timer and no element that was not here before. */
  const caps = useMemo(
    () => capabilities({ is_client: session.is_client, can_edit_collections: session.can_edit_collections }, collections),
    [session.is_client, session.can_edit_collections, collections],
  );
  const curator = caps.curator;
  /** The studio as curator copy names it ("Send to Sharma Films"). */
  const studio = studioLabel(event.company_name);

  /* ── face search, and what a Guest is left with without it ──────────────
     Four flags, derived once here and threaded everywhere, because every one
     of them is read by both shells and by half a dozen child components. */

  /** The Studio's per-event switch. Off means no selfie step, no My Photos
   *  anywhere, and no face-search call from this screen. */
  const faceSearchOn = prefs.face_search_enabled;
  /** A validated selfie — the thing My Photos is actually built on. A Guest who
   *  skipped the scan has none, and neither has one who never got that far. */
  const hasSelfie = !!session.selfie_id;
  /** The guest's picture for the top bars and the profile sheet: their profile
   *  face once the backend serves those, their selfie before (see
   *  lib/profile-face.ts). */
  const photoUrl = guestPhotoUrl(session);
  const profileFace = profileFaceServed(session);
  /**
   * The event has something for a Guest without the passcode to look at.
   *
   * An EXPLICIT flag from the landing endpoint (any media in a public folder,
   * videos included). It used to be read off `sample_media_urls.length`, which
   * was right only while the welcome strip was built from public folders; the
   * strip can show PRIVATE photos now (as separate teaser copies), so its
   * length says nothing about what a Guest without the passcode may see, and
   * reading it that way would make the passcode optional for a Guest facing an
   * empty gallery. The fallback covers only a backend that predates the flag.
   */
  const hasPublicPhotos = event.has_public_photos ?? (event.sample_media_urls?.length ?? 0) > 0;
  /**
   * The passcode stops being optional. With face search off there is no matched
   * set, and with no public folder there are no Highlights either — so this
   * Guest can currently see nothing at all, and a dismissible "Unlock" hidden
   * in the toolbar would leave them staring at an empty gallery wondering what
   * they did wrong. Raised as a sheet they cannot dismiss instead.
   */
  const passcodeRequired = !faceSearchOn && !unlocked && !hasPublicPhotos;

  // The Studio's required visit. Asked of EVERY Guest once per gallery, at
  // their FIRST DOWNLOAD — never in front of the gallery itself any more (see
  // withVisitGate below).
  const gate = useMemo(
    () =>
      resolveSocialVisitGate({
        socialLinks: event.company_social_links,
        mandatoryPlatform: event.company_mandatory_visit_platform,
        preferences: prefs,
        includeCompanyBranding: event.include_company_branding,
      }),
    [event.company_social_links, event.company_mandatory_visit_platform, event.include_company_branding, prefs],
  );
  // Satisfaction is once per event and platform-independent by design — see the
  // comment on `mandatory_link_visited_at`.
  const needsSocialVisit = !!gate && !session.mandatory_link_visited_at;
  // The intake sheet asks name and team only (see intakeNeeds). The visit is
  // NOT there any more.

  /** The Guest opened the gate's link from the sheet. Local and optimistic: set
   *  by the link's own click, before (and regardless of) the record request. */
  const [visitedPlatform, setVisitedPlatform] = useState<SocialPlatformKey | null>(null);
  /** The record request fired by that click, resolving to the stored stamp or
   *  null on any failure. It never rejects. */
  const visitAttempt = useRef<Promise<{ mandatory_link_visited_at: number | null; mandatory_link_platform: string | null } | null> | null>(null);

  const sendVisit = useCallback(
    (platform: SocialPlatformKey) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VISIT_RECORD_TIMEOUT_MS);
      return recordSocialVisit(uniqueIdentifier, platform, controller.signal)
        .catch((err) => {
          console.warn("[recordSocialVisit] failed", err);
          return null;
        })
        .finally(() => clearTimeout(timer));
    },
    [uniqueIdentifier],
  );

  const onVisit = useCallback(
    (platform: SocialPlatformKey) => {
      setVisitedPlatform(platform);
      // One request per sheet; "Open again" doesn't resend. A failure is
      // retried once from Continue instead.
      if (!visitAttempt.current) visitAttempt.current = sendVisit(platform);
    },
    [sendVisit],
  );

  async function submitIntake(answer: IntakeAnswer) {
    onSessionChange(await saveIntake(uniqueIdentifier, answer));
    // A like tapped before the name was given waited for it (see toggleLike):
    // apply it now that the Guest is signed in with a name.
    const waiting = pendingLikeRef.current;
    pendingLikeRef.current = null;
    if (waiting) toggleLikeRef.current(waiting.item, waiting.extraBump);
  }

  /* ── the required visit, at the first download ──────────────────────────
   *
   * `withVisitGate(action)` is what every download entry point goes through:
   * with no live gate, or a Guest who has already opened the link, the action
   * runs now; otherwise it is remembered, the sheet opens, and Continue records
   * the visit and then runs it ONCE. Dismissing the sheet cancels the download
   * and records nothing, so the next download asks again. Browsing is never
   * blocked.
   *
   * `visitedRef` rather than the session alone: the remembered action runs
   * straight after the session patch, in the same tick, and anything inside it
   * that asked the gate again would read the pre-patch session from its
   * closure and open the sheet a second time. */
  const [visitGateOpen, setVisitGateOpen] = useState(false);
  const [visitSaving, setVisitSaving] = useState(false);
  const pendingDownload = useRef<(() => void) | null>(null);
  const visitedRef = useRef(!needsSocialVisit);
  useEffect(() => {
    if (!needsSocialVisit) visitedRef.current = true;
  }, [needsSocialVisit]);

  const withVisitGate = useCallback(
    (action: () => void) => {
      if (!gate || visitedRef.current) {
        action();
        return;
      }
      pendingDownload.current = action;
      setVisitGateOpen(true);
    },
    [gate],
  );

  const dismissVisitGate = useCallback(() => {
    pendingDownload.current = null;
    setVisitGateOpen(false);
  }, []);

  async function continueVisitGate() {
    if (!visitedPlatform) return;
    setVisitSaving(true);
    // The visit never blocks the download. A failed or timed-out record is
    // retried once here; if that fails too the Guest gets their download on a
    // local stamp. The Studio losing one recorded click is nothing; a Guest
    // refused their wedding photos is a support call and a broken promise. (On
    // a reload before a record lands, the Guest is simply asked again.)
    const result = (await visitAttempt.current) ?? (await sendVisit(visitedPlatform));
    visitedRef.current = true;
    onSessionChange({
      mandatory_link_visited_at: result?.mandatory_link_visited_at ?? Date.now(),
      mandatory_link_platform: result?.mandatory_link_platform ?? visitedPlatform,
    });
    setVisitSaving(false);
    setVisitGateOpen(false);
    const action = pendingDownload.current;
    pendingDownload.current = null;
    action?.();
  }

  /**
   * Select mode exists solely to download a subset — its action bar is Cancel +
   * Download and nothing else. With downloads off it is a dead end, so the
   * entry points are hidden and entering it is refused outright.
   */

  // One value governs every review affordance in the gallery: the pop-up, the
  // top-bar link (both breakpoints) and the outro CTA each render behind a
  // `reviewUrl &&`, so null here removes them all. Null when the Studio has no
  // listing, has switched reviews off company-wide, or has switched them off
  // for this event (the company field is read `!== false` — see the helper).
  const reviewUrl = resolveGoogleReviewUrl({
    placeId: event.company_google_place_id,
    gmbLink: event.company_gmb_link,
    enabledGlobally: event.company_google_review_enabled,
    enabledForEvent: prefs.show_google_review,
  });
  // Contact opens a WhatsApp chat with the studio's number (digits only).
  // company_whatsapp_number is the OTP-verified field; company_contact_number
  // is a legacy fallback for delivery pages published before its removal.
  const waNumber = (event.company_whatsapp_number || event.company_contact_number || "").replace(/\D/g, "");
  const contactUrl = waNumber ? `https://wa.me/${waNumber}` : null;

  const [view, setView] = useState<"home" | "gallery">("home");
  /**
   * Which tab the grid opens on. "My Photos" is only ever the right landing
   * place for a Guest who has something in it — or who is being invited to
   * scan, with nowhere better to go:
   *   - face search off  → All, the only tab there is;
   *   - has a selfie     → My Photos, as before;
   *   - skipped the scan → All when there IS an All worth showing (unlocked, or
   *     public folders), otherwise My Photos, whose scan prompt is that Guest's
   *     best way into the gallery.
   */
  const [tab, setTab] = useState<GalleryTab>(() => {
    if (!faceSearchOn) return "all";
    if (hasSelfie) return "mine";
    return unlocked || hasPublicPhotos ? "all" : "mine";
  });
  const [folder, setFolder] = useState<string>(ALL);
  const [likedView, setLikedView] = useState(false);

  const [items, setItems] = useState<GuestMediaItem[]>([]);
  /**
   * Which view the photos in `items` answer: the view's `base` (tab, Liked,
   * folder; see `viewBase` below) and, for a feed, its key. Set with every
   * first page. It is what lets a face filter change keep the photos on
   * screen, dimmed, while the next set loads (same base), and what keeps a
   * failed first page from leaving another view's photos passing for this one.
   */
  const [itemsView, setItemsViewState] = useState<ItemsView | null>(null);
  const itemsViewRef = useRef<ItemsView | null>(null);
  const setItemsView = useCallback((v: ItemsView | null) => {
    itemsViewRef.current = v;
    setItemsViewState(v);
  }, []);
  const [folders, setFolders] = useState<CustomFolder[]>([]);
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>({});
  const [totalForView, setTotalForView] = useState(0);
  /** Total for the unfiltered "All" view of the CURRENT tab — drives the All
   *  pill's count, which `folderCounts` (custom folders only) can't supply.
   *  Captured whenever an unfiltered view loads; a folder selection doesn't
   *  change the tab, so it stays valid while a folder pill is active. */
  const [allCount, setAllCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** Select-all is modelled as SCOPE MINUS EXCLUSIONS, never as a materialised
   *  id list: collecting every id would cost a full pagination walk per tap,
   *  hold thousands of ids in state for nothing, and still race infinite
   *  scroll. With this shape, tiles loaded later render checked for free. */
  const [selectAll, setSelectAll] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const [passcodeOpen, setPasscodeOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  /**
   * My People's pager, which the friends surface used to hand over. Nothing
   * sets it now that My People is retired (see the note at the top), so it
   * stays null; the paging it shares with the face filter lives on as
   * `activeFeed`.
   */
  const [groupFeed] = useState<GroupFeed | null>(null);
  /**
   * Whether the friends directory behind the feed is still coming.
   *
   * Without this the tab cannot tell a slow load from a failed one: both leave
   * `groupFeed` null, and the grid renders null as a skeleton. A guest whose
   * directory request failed sat on that skeleton for ever.
   */
  const [groupState] = useState<"loading" | "ready" | "error">("loading");
  const [groupCursor, setGroupCursor] = useState<GroupCursor | null>(null);
  /**
   * Which bucket each loaded item belongs to, parallel to `items`.
   *
   * Kept beside the list rather than folded into it, so `items` stays exactly
   * the shape every other tab produces — one flat array, which is what the
   * lightbox, the selection and the download planner all read.
   */
  const [itemBuckets, setItemBuckets] = useState<number[]>([]);
  /**
   * Whether the gallery offers My People at all: whenever the feature is live
   * for this Guest — answered or NOT. It used to wait for an answer, but the
   * tab is now where the question is asked (its first visit opens the
   * preference sheet), so it has to be there before one.
   *
   * `faceSearchOn` still gates it: the feed is an intersection of face-matched
   * sets, and without face search there is nothing to intersect.
   *
   * THE DEFAULT FOR A GUEST WHO NEVER ANSWERS — backend behaviour, nothing to
   * build, and deliberately never shown anywhere in this UI: their name and
   * face picture stay visible to other guests (the face through the v1.3 scan
   * consent), and others can only send them a request — `allows()` is false
   * for `choice: null` unless the Guest named that person themselves.
   */
  const showPeopleTab = false;
  /**
   * The bulk-download pre-flight + progress surface. Every bulk download in this
   * gallery goes through it — the modal is where the plan is shown, the tier is
   * chosen and progress lives, so there is no separate progress toast any more.
   * Single-photo downloads still bypass it entirely.
   */
  /** Email the team when a download fails. Guests have been hitting failures we
   *  can't reproduce, so every one is reported with the browser, the phone and
   *  the reason; the backend adds who the Guest is from their token. */
  const reportFailure = useCallback(
    (failure: DownloadFailure) => void reportDownloadFailure(uniqueIdentifier, failure),
    [uniqueIdentifier],
  );
  // Smart Selects "All downloaded": record which photos this guest downloads
  // and how each download ended. Fire-and-forget, so a failure here never
  // touches the download itself. One session per method that ran; the flow says
  // when each begins and ends. The type comes from the entry point
  // (`startDownload`).
  const bulkSessions = useMemo(
    () =>
      createSessionTracker({
        record: (ids, type) =>
          recordDownloadSession(uniqueIdentifier, bookingId, type, ids).then((r) => r.session_id ?? null),
        finish: (id, outcome) =>
          void finishDownloadSession(uniqueIdentifier, bookingId, id, outcome).catch(() => {}),
      }),
    [uniqueIdentifier, bookingId],
  );
  const downloadFlow = useDownloadFlow({ onFailure: reportFailure, sessions: bulkSessions });
  const zipping = downloadFlow.state.open;
  /** Server-derived: may this viewer pick an unwatermarked archive tier? Comes
   *  back on the first page of get-media. Advisory only — the URL endpoint
   *  re-checks and is the real gate. */
  const [archiveAccess, setArchiveAccess] = useState(false);
  /** A plain message, or (collections' reversible actions) one with Undo. */
  const [toast, setToast] = useState<string | { text: string; undo?: () => void; action?: ToastAction } | null>(null);
  const notify = useCallback(
    (text: string, undo?: () => void, action?: ToastAction) => setToast(undo || action ? { text, undo, action } : text),
    [],
  );
  const [nudge, setNudge] = useState<NudgeReason | null>(null);
  /** One action-triggered nudge (download OR likes) per page load. */
  const actionNudgeShown = useRef(false);
  /** One gentle on-load nudge per page load; latched on dismiss too. */
  const loadNudgeShown = useRef(false);

  // Highlights (B2): a locked (non-host) guest picking "All Photos" is no
  // longer forced back to "mine" — the backend scopes that request to public
  // (Highlights) folders on its own via the guest's real session, so the tab
  // the guest sees always matches the tab that's actually requested.
  // With face search off, "mine" is not a view this gallery has — pin every
  // request and every empty state to All, whatever `tab` happens to hold (a
  // Guest can be sitting on My Photos when the Studio flips the switch).
  /**
   * With face search off there is no My Photos — and no My People either, since
   * a group feed is an intersection of face-matched sets. Either tab can be the
   * one a Guest is sitting on when the Studio flips the switch, so both fall
   * back to All here rather than being merely hidden.
   */
  const effTab: GalleryTab = !faceSearchOn
    ? "all"
    : // A Guest can be sitting on My People when the tab stops being offered —
      // the studio switches the feature off mid-visit. Pinning it back to My
      // Photos here means the grid never holds a feed whose segment has gone.
      tab === "group" && !showPeopleTab
      ? "mine"
      : tab;
  /**
   * Is the grid being driven by the bucketed friends feed?
   *
   * `effTab === "group"` was standing in for this and it is not the same
   * question, because Liked is a FILTER rather than a tab: tapping Liked in the
   * bottom nav sets `likedView` and leaves `tab` where it was. From My People
   * that left `effTab === "group"` true, so the gallery loader bailed out, the
   * group pager kept ownership of `items`, and Liked showed My People's photos.
   * From My Photos or All the same tap worked, which is why it looked like a
   * Liked bug rather than a My People one.
   *
   * Every place that asks "is this the group view?" has to mean THIS.
   */
  const groupView = effTab === "group" && !likedView;
  const loadingMoreRef = useRef(false);

  /* ── the face filter ────────────────────────────────────────────────────
     A bar of faces under the tabs that narrows the tab to photos with the
     people picked. Which tab gets one:
       - My Photos, for anyone with a selfie: people in their own photos;
       - All Photos, for a host (every Client is one): everyone in the event;
       - All Photos for a Guest without the passcode (Highlights, when there
         are public photos): the people in the public folders only;
       - never Liked (a filter that leaves `tab` where it was, hence
         `likedView` and not `effTab`), never My People, never with face
         search off.
     With no chip selected none of this touches the grid: `feedView` stays
     whatever `groupView` is, and every loader runs exactly as before. */

  /** This visit's `search-selfie` has answered (or there is nothing to
   *  search). The chips wait for it: the search is where the backend stores
   *  the viewer's own face, which is what keeps them off their own bar. */
  const [searchSettled, setSearchSettled] = useState(false);
  const faceScope: FaceFilterScope | null =
    !faceSearchOn || likedView || effTab === "group"
      ? null
      : effTab === "mine"
        ? hasSelfie
          ? "mine"
          : null
        : unlocked
          ? "all"
          : hasPublicPhotos
            ? "public"
            : null;
  const face = useFaceFilter({
    uid: uniqueIdentifier,
    bookingId,
    enabled: faceSearchOn,
    searchSettled,
    scope: faceScope,
    onReauth,
    retryKey: reloadKey,
  });
  /** A chip is selected on the tab in view. */
  const faceActive = face.active;
  /**
   * Is the grid being driven by a feed (My People's, or the face filter's)
   * rather than by the gallery loader? Every place that pages, counts or
   * downloads a feed asks THIS, never `groupView` alone.
   */
  const feedView = groupView || faceActive;
  const activeFeed = groupView ? groupFeed : faceActive ? face.feed : null;
  /** A feed view whose first answer has not landed yet: the grid shows the
   *  loading state, and nothing may be selected or downloaded from it. */
  const feedPending = feedView && !activeFeed;
  /** Bulk like, for every guest: it rides the collections switch (the
   *  session's block), like the rest of this release's new writes. */
  const bulkLikeOn = collections?.enabled === true;
  /** Select mode exists to act on a subset: to download it, to like it, or
   *  for a curator to save it to a collection. With downloads off and the
   *  switch off it would be a dead end, so it has no way in; and nobody may
   *  start one on a grid that is still loading. */
  const canSelect = (canDownload || curator || bulkLikeOn) && !feedPending;
  /** The grid's view apart from the face filter. A change here is a new view
   *  (the skeleton); a face filter change on the same base is not. Read by the
   *  loaders through the ref, when their first page lands. */
  const viewBase = `${effTab}|${likedView ? "liked" : ""}|${folder}`;
  const viewBaseRef = useRef(viewBase);
  useEffect(() => {
    viewBaseRef.current = viewBase;
  });
  /** A first page failed. The photos on screen stay only if they ARE the view
   *  that failed (a background reload of it); another view's photos would pass
   *  for this one's under the error, so they go and the error state shows. */
  const dropItemsUnlessShowing = useCallback(
    (feed: string | null) => {
      const shown = itemsViewRef.current;
      if (shown && shown.base === viewBaseRef.current && shown.feed === feed) return;
      setItems([]);
      setItemsView(null);
    },
    [setItemsView],
  );

  /**
   * "Download all", for whom and where.
   *
   * A Guest with the passcode, anywhere. A Guest WITHOUT it, on the two tabs
   * that are theirs: My Photos (when they have a selfie and something in it)
   * and My People (when the feed has photos). Never on All Photos or Liked
   * without the passcode. `!likedView` is spelled out because Liked is a
   * filter that leaves `tab` where it was — `effTab === "mine"` alone stays
   * true under it.
   *
   * Nothing downstream assumes a Host: `currentScope()` scopes My Photos and My
   * People to `{ mine: true }`, My People passes its own id list, the
   * unwatermarked tier is the server's per-viewer `archive_access` (for
   * `host_only` a non-host gets the watermarked copy, and the URL endpoint
   * re-checks and intersects with the Guest's own matched set), and the file
   * name comes from `nameForScope`. The ZIP is built in the browser, so there
   * is no backend zip state to gate on. The studio preference gates it too.
   */
  const canDownloadAll =
    canDownload &&
    (unlocked ||
      (!likedView && effTab === "mine" && hasSelfie && totalForView > 0) ||
      (feedView && (activeFeed?.total ?? 0) > 0)) &&
    // Never while a feed is still loading: there is nothing on screen to
    // describe, and the planner would fall back to the unfiltered scope.
    !feedPending;

  // The guest's matched media_ids drive "My Photos" and the match count. They're
  // not stored server-side: the cached set (from a fresh scan or an earlier
  // visit in this tab) only seeds the initial render so the grid can paint
  // immediately — search-selfie still re-runs on every mount below, because the
  // studio keeps uploading and yesterday's match set misses today's photos.
  // With face search off there is no matched set and never will be: start at
  // EMPTY rather than null (null means "still resolving" and would hold the
  // media loader forever), and ignore the per-tab cache, which may still hold
  // a set from before the Studio switched it off.
  const [mediaIds, setMediaIds] = useState<string[] | null>(() =>
    faceSearchOn ? getCachedMediaIds(uniqueIdentifier) : [],
  );
  // Captured once at mount: whether the match count still needs to resolve
  // during THIS visit (a fresh scan, or a returning guest whose cache was
  // empty). Drives the dismissible "Found N photos" banner below — a guest
  // who already had a warm cache at mount (mediaIds non-null from the start)
  // has seen their count before, so no banner replay on every reload.
  const [mediaIdsResolvingThisVisit] = useState(() => mediaIds === null);
  const [matchBannerDismissed, setMatchBannerDismissed] = useState(false);
  const showMatchBanner =
    mediaIdsResolvingThisVisit && mediaIds !== null && mediaIds.length > 0 && !matchBannerDismissed;

  /* ── photos still being scanned ─────────────────────────────────────────
     A photo is in the gallery when it is uploaded but only findable once it is
     scanned, so an early search finds some of a Guest's photos and not others.
     The session re-check below carries where the scanning stands
     (lib/photo-scan.ts), and searches again when there may be more to find.

     A later search never swaps the grid under the Guest: a new set reloads it
     from the first page, which would lose their place, their selection or the
     photo they have open. It waits in `foundIds` behind a "Show" button. */
  const [photoScan, setPhotoScan] = useState<PhotoScan | null>(null);
  const [foundIds, setFoundIds] = useState<string[] | null>(null);
  /** Bumped to run the face search again in the background. */
  const [searchKey, setSearchKey] = useState(0);
  const backgroundSearchRef = useRef(false);
  const lastSearchAtRef = useRef(0);
  /** Checks answered so far; drives the next one (see the effect below). */
  const [scanChecks, setScanChecks] = useState(0);
  const scanWanted = faceSearchOn && hasSelfie && searchSettled;
  const stillFinding = photoScan?.state === "processing";
  /** My Photos itself is on screen, not Liked or another tab. */
  const onMyPhotos = faceSearchOn && hasSelfie && effTab === "mine" && !likedView;
  const foundCount = foundIds ? newPhotoCount(mediaIds ?? [], foundIds) : 0;
  const mediaIdsRef = useRef(mediaIds);
  const onMyPhotosRef = useRef(onMyPhotos);
  const scanWantedRef = useRef(scanWanted);
  useEffect(() => {
    mediaIdsRef.current = mediaIds;
    onMyPhotosRef.current = onMyPhotos;
    scanWantedRef.current = scanWanted;
  });

  // EventFlow rebuilds `onReauth` on every render of its own, so it's read
  // through a ref rather than being a dependency below — otherwise an unrelated
  // session patch (a passcode unlock, say) would fire a second face search.
  const onReauthRef = useRef(onReauth);
  useEffect(() => {
    onReauthRef.current = onReauth;
  });

  // Same reasoning as onReauthRef, for the access re-check further down: it
  // subscribes window listeners once, and EventFlow hands it a fresh
  // `onSessionChange` on every render of its own. Read through refs so a
  // re-render never tears the listeners down and rebuilds them.
  const onSessionChangeRef = useRef(onSessionChange);
  const guestTypeRef = useRef(session.guest_type);
  const onFriendFinderChangeRef = useRef(onFriendFinderChange);
  const onCollectionsChangeRef = useRef(onCollectionsChange);
  const faceRefreshRef = useRef(face.refreshRequest);
  const sessionRef = useRef(session);
  useEffect(() => {
    onSessionChangeRef.current = onSessionChange;
    guestTypeRef.current = session.guest_type;
    onFriendFinderChangeRef.current = onFriendFinderChange;
    onCollectionsChangeRef.current = onCollectionsChange;
    faceRefreshRef.current = face.refreshRequest;
    sessionRef.current = session;
  });

  /**
   * The profile face, right after a first scan.
   *
   * The backend crops it after a search answers, so a guest who has just
   * scanned has none yet. Once per visit, a few seconds after the first search
   * that found them, the session is read again if the face is still missing.
   * Otherwise it simply appears on the next visit (or the next focus refresh,
   * below). One timer, never a polling loop, and only while the backend serves
   * profile faces at all.
   */
  const profileFaceRecheckedRef = useRef(false);
  const profileFaceTimerRef = useRef<number | null>(null);
  const recheckProfileFaceSoon = useCallback(() => {
    if (profileFaceRecheckedRef.current) return;
    profileFaceRecheckedRef.current = true;
    const current = sessionRef.current;
    if (!profileFaceServed(current) || current.profile_face_url) return;
    profileFaceTimerRef.current = window.setTimeout(async () => {
      try {
        const { guest } = await getGuestSession(uniqueIdentifier);
        if (profileFaceServed(guest)) onSessionChangeRef.current({ profile_face_url: guest.profile_face_url ?? null });
      } catch {
        /* a background read nobody asked for: the next visit shows it */
      }
    }, PROFILE_FACE_RECHECK_MS);
  }, [uniqueIdentifier]);
  const recheckProfileFaceSoonRef = useRef(recheckProfileFaceSoon);
  useEffect(() => {
    recheckProfileFaceSoonRef.current = recheckProfileFaceSoon;
  });
  useEffect(
    () => () => {
      if (profileFaceTimerRef.current) window.clearTimeout(profileFaceTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    // Nothing to search for, and the backend would refuse anyway (it checks the
    // same switch on the way in, to catch exactly this tab).
    if (!faceSearchOn) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve(); // defer — no synchronous setState in the effect body
      if (cancelled) return;
      if (!session.selfie_id) {
        setMediaIds([]); // no selfie to search with → empty matched set
        setSearchSettled(true);
        return;
      }
      const background = backgroundSearchRef.current;
      backgroundSearchRef.current = false;
      lastSearchAtRef.current = Date.now();
      try {
        const res = await searchSelfie(uniqueIdentifier, {
          selfie_id: session.selfie_id,
          booking_id: bookingId,
        });
        if (cancelled) return;
        const ids = res.data ?? [];
        setCachedMediaIds(uniqueIdentifier, ids);
        const shown = mediaIdsRef.current ?? [];
        if (background) {
          setPhotoScan((prev) => prev && { ...prev, search_stale: false });
          // Offered, not swapped in, unless there is nothing on screen to lose.
          if (shown.length > 0 || !onMyPhotosRef.current) {
            setFoundIds(newPhotoCount(shown, ids) > 0 ? ids : null);
            return;
          }
        }
        setFoundIds(null);
        // Hold on to the previous array when the match set is unchanged: its
        // identity is a dependency of the media loader below, so swapping in an
        // equal-but-new array would refetch the first page for nothing.
        setMediaIds((prev) => (prev && sameIds(prev, ids) ? prev : ids));
        setSearchSettled(true);
        if (ids.length > 0) recheckProfileFaceSoonRef.current();
      } catch (err) {
        if (cancelled) return;
        if (err instanceof GuestAuthError) {
          onReauthRef.current();
          return;
        }
        // Search failed — keep showing the last known match set rather than an
        // empty gallery. Only a cold cache falls back to "no matches", which
        // also unblocks the media loader (it waits on a non-null value).
        setMediaIds((prev) => prev ?? []);
        setSearchSettled(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uniqueIdentifier, bookingId, session.selfie_id, faceSearchOn, searchKey]);

  // Seed the liked set from the server's per-photo liked_by_me flag so hearts
  // persist across reloads (additive — optimistic toggles still win in-session).
  const seedLikes = useCallback((media: GuestMediaItem[]) => {
    setLiked((prev) => {
      let changed = false;
      const n = new Set(prev);
      for (const m of media) {
        if (m.liked_by_me && !n.has(m._id)) {
          n.add(m._id);
          changed = true;
        }
      }
      return changed ? n : prev;
    });
  }, []);

  // Load the first page whenever the view (tab/folder/liked) changes. Waits for
  // the matched set to resolve first — the backend restricts non-host guests to
  // those ids, so firing before they're known would return an empty gallery.
  useEffect(() => {
    if (mediaIds === null) return;
    // Nothing this Guest can see yet, so nothing worth asking for: the request
    // would come back empty and the required passcode sheet is over the grid
    // anyway. The unlock path bumps `reloadKey`, and unlocking also clears
    // `passcodeRequired`, so the first real load happens the moment they are in.
    if (passcodeRequired) return;
    // My People and the face filter are paged by their own effect below,
    // against a feed rather than a scope. Bailing out HERE rather than
    // branching inside keeps this effect's dependency list about the view:
    // adding the feed to it would refetch My Photos every time a feed changed.
    if (feedView) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve(); // defer — no synchronous setState in the effect body
      if (cancelled) return;
      setLoading(true);
      setLoadError(false);
      // A fresh page-1 load replaces the result set under any live selection —
      // a reloadKey retry or an unlock must not leave an "All 4,812 selected"
      // banner describing photos that are no longer on screen.
      setSelectAll(false);
      setExcluded(new Set());
      setSelected(new Set());
      try {
        const res = await getGuestMedia(uniqueIdentifier, bookingId, {
          mine: !likedView && effTab === "mine",
          onlyLiked: likedView,
          customFolderId: likedView || folder === ALL ? undefined : folder,
          skip: 0,
          limit: PAGE,
        }, mediaIds);
        if (cancelled) return;
        const media = res.media ?? [];
        setItems(media);
        setItemsView({ base: viewBaseRef.current, feed: null });
        if (res.customFolders) setFolders(res.customFolders);
        if (res.folderCounts) setFolderCounts(res.folderCounts);
        const total = typeof res.total === "number" ? res.total : media.length;
        setTotalForView(total);
        if (!likedView && folder === ALL) setAllCount(total);
        setArchiveAccess(res.archive_access === true);
        seedLikes(media);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof GuestAuthError) onReauth();
        else {
          setLoadError(true);
          dropItemsUnlessShowing(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uniqueIdentifier, bookingId, effTab, feedView, folder, likedView, onReauth, reloadKey, seedLikes, mediaIds, passcodeRequired, setItemsView, dropItemsUnlessShowing]);

  /**
   * A feed's first page: My People's, or the face filter's.
   *
   * Keyed on `activeFeed?.key` — a signature of the feed's contents — rather
   * than on the feed object: the people screen patches its payload optimistically
   * on every tap, and rebuilding an identical feed must not reload the grid
   * under the guest. The feed itself is read through a ref for the same reason.
   */
  const activeFeedRef = useRef<GroupFeed | null>(null);
  useEffect(() => {
    activeFeedRef.current = activeFeed;
  });
  const activeFeedKey = activeFeed?.key ?? null;

  useEffect(() => {
    if (!feedView) return;
    const feed = activeFeedRef.current;
    // The feed has not arrived yet (the friends payload, or the answer for a
    // face selection). The grid holds its loading state meanwhile.
    if (!feed) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve(); // defer — no synchronous setState in the effect body
      if (cancelled) return;
      setLoading(true);
      setLoadError(false);
      // Same reasoning as the gallery loader: a fresh result set must not leave
      // a selection banner describing photos that are no longer on screen.
      setSelectAll(false);
      setExcluded(new Set());
      setSelected(new Set());
      try {
        const page = await feed.loadPage(null);
        if (cancelled) return;
        setItems(page.items);
        setItemsView({ base: viewBaseRef.current, feed: feed.key });
        setItemBuckets(page.items.map(() => page.bucket));
        setGroupCursor(page.nextCursor);
        // Exact, and known before a single request: the feed is an
        // intersection the client already holds.
        setTotalForView(feed.total);
        seedLikes(page.items);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof GuestAuthError) onReauth();
        else {
          setLoadError(true);
          dropItemsUnlessShowing(feed.key);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [feedView, activeFeedKey, reloadKey, seedLikes, onReauth, setItemsView, dropItemsUnlessShowing]);

  const loadMore = useCallback(async () => {
    // My People knows it is finished from its CURSOR, not from a count: a photo
    // deleted since the last face scan would leave `items.length` short of
    // `total` for ever, and the grid would keep asking for a page that is not
    // there.
    if (feedView) {
      const feed = activeFeedRef.current;
      if (loadingMoreRef.current || !feed || !groupCursor) return;
      loadingMoreRef.current = true;
      setLoadingMore(true);
      try {
        const page = await feed.loadPage(groupCursor);
        if (page.items.length) {
          seedLikes(page.items);
          setItems((prev) => {
            const seen = new Set(prev.map((m) => m._id));
            const fresh = page.items.filter((m) => !seen.has(m._id));
            // The bucket array is extended in the SAME step, against the same
            // filtered list, so the two can never drift apart.
            setItemBuckets((buckets) => [...buckets, ...fresh.map(() => page.bucket)]);
            return [...prev, ...fresh];
          });
        }
        setGroupCursor(page.nextCursor);
      } catch {
        /* leave as-is; scrolling again retries */
      } finally {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
      return;
    }

    if (loadingMoreRef.current || items.length >= totalForView) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await getGuestMedia(uniqueIdentifier, bookingId, {
        mine: !likedView && effTab === "mine",
        onlyLiked: likedView,
        customFolderId: likedView || folder === ALL ? undefined : folder,
        skip: items.length,
        limit: PAGE,
      }, mediaIds ?? []);
      const more = res.media ?? [];
      if (more.length) {
        seedLikes(more);
        setItems((prev) => {
          const seen = new Set(prev.map((m) => m._id));
          return [...prev, ...more.filter((m) => !seen.has(m._id))];
        });
      }
    } catch {
      /* leave as-is; scrolling again retries */
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [uniqueIdentifier, bookingId, effTab, feedView, folder, likedView, items.length, totalForView, seedLikes, mediaIds, groupCursor]);

  useEffect(() => {
    if (!toast) return;
    // Long enough to reach for Undo, and a little longer when it also offers
    // Review; a plain message stays as it always did.
    const id = setTimeout(() => setToast(null), typeof toast === "string" ? 2600 : toast.action ? 6500 : 5000);
    return () => clearTimeout(id);
  }, [toast]);

  // Server returns the right set per view, so no client-side filtering.
  const displayed = items;

  /* ── closing the viewer ─────────────────────────────────────────────────
     Every close goes through here: the viewer's own X / back chevron / Esc,
     the system back gesture (useViewerHistory), and the bulk download closing
     it. Two things ride on it: the history entry the viewer pushed is popped
     (useViewerHistory sees the viewer go to closed), and the grid is asked to
     bring the photo the guest was last looking at into view, because the reel
     can travel far from where it was opened. */
  const [reveal, setReveal] = useState<{ id: string; seq: number } | null>(null);
  const closeViewer = useCallback(() => {
    const id = viewerIndex != null ? displayed[viewerIndex]?._id : undefined;
    setViewerIndex(null);
    if (id) setReveal((r) => ({ id, seq: (r?.seq ?? 0) + 1 }));
  }, [viewerIndex, displayed]);
  useViewerHistory(viewerIndex != null, closeViewer);

  /* ── selection, as scope-minus-exclusions ───────────────────────────────
     `isSelected` is threaded down to the grid instead of a Set, so a tile the
     infinite scroll hasn't loaded yet still resolves correctly the moment it
     arrives — there is no second source of truth to drift from. */
  const isSelected = useCallback(
    (id: string) => (selectAll ? !excluded.has(id) : selected.has(id)),
    [selectAll, excluded, selected],
  );
  /** Preview only. `totalForView` is the server's `total`, which
   *  fetchMediaEntriesForZip warns may be capped; the completion toast reports
   *  the number actually zipped, and that one is the truth. */
  const selectedCount = selectAll ? Math.max(0, totalForView - excluded.size) : selected.size;
  const allSelected = selectAll && excluded.size === 0;
  const selectionLabel = allSelected
    ? `All ${selectedCount.toLocaleString("en-IN")} selected`
    : `${selectedCount.toLocaleString("en-IN")} selected`;
  const selectionHint = selectedCount > LARGE_SELECTION ? "This can take a few minutes." : undefined;
  const hasMore = feedView ? groupCursor !== null : items.length < totalForView;
  /**
   * My People is also "loading" while its pager has not arrived.
   *
   * Without this, tapping the tab before the friends payload resolves would
   * leave the PREVIOUS tab's photos on screen under a My People header — the
   * grid's own `loading` only goes true once there is a feed to ask.
   */
  /**
   * The face filter changed and the new set's first page is not on screen yet,
   * though nothing is loading at this instant: the frame between a selection's
   * answer (or Clear) and its loader switching `loading` on. Without it the old
   * photos lit up for that frame between two dimmed ones.
   */
  const faceUnpainted =
    !loadError &&
    itemsView?.base === viewBase &&
    (feedView ? !!activeFeed && itemsView.feed !== activeFeed.key : itemsView.feed !== null);
  const waiting =
    loading ||
    (groupView && !groupFeed && groupState === "loading") ||
    // A face selection's answer: the grid waits for it rather than passing
    // the previous photos off as the new selection's.
    face.pending ||
    faceUnpainted;
  /**
   * The face filter moved the grid on (a tap on the bar, the box's button,
   * Clear) and the next set is on its way: the photos on screen stay, dimmed
   * and inert, instead of a skeleton flashing on every tap. Only on the SAME
   * base view; a new tab, folder or Liked still shows the skeleton.
   */
  const refreshing = waiting && items.length > 0 && itemsView?.base === viewBase;
  const showLoading = waiting && !refreshing;
  /** My People asked for its directory and did not get one. Distinct from an
   *  empty group, which is a real answer with its own empty state. */
  const groupFailed = groupView && !groupFeed && groupState === "error";
  /** The face selection could not be fetched. Retry (`reloadKey`) asks again. */
  const faceFailed = faceActive && face.failed;
  const galleryDone = !waiting && !loadError && items.length > 0 && !hasMore;

  /**
   * The review nudge appears at most twice per page load and never two at
   * once: a gentle one shortly after the gallery first renders, and one in
   * response to an action (download, or liking several photos). Both are
   * latched by refs, so a dismissal sticks until the next full reload.
   */
  const triggerNudge = useCallback(
    (reason: "download" | "likes") => {
      if (!reviewUrl) return;
      if (actionNudgeShown.current) return; // one action nudge, whichever fires first
      actionNudgeShown.current = true;
      // Cancel any still-pending load nudge so the two can never stack; an
      // action nudge is the more relevant of the two, so it takes over.
      loadNudgeShown.current = true;
      setNudge(reason);
    },
    [reviewUrl],
  );

  // Gentle nudge once the guest has liked several photos this session.
  useEffect(() => {
    if (liked.size >= LIKE_NUDGE_THRESHOLD) triggerNudge("likes");
  }, [liked.size, triggerNudge]);

  // …and once, a few seconds after the gallery first paints. setState only
  // happens inside the timer (never synchronously in the effect body).
  // Gated on the guest actually looking at photos: desktop is one continuous
  // scroll so that's always true, but on mobile the data loads while Home is
  // still showing — without this the nudge would pop over the Home tab before
  // any gallery had rendered. Nor while the intake sheet is up: a Guest who
  // is still being asked for their name is not looking at photos yet, and two
  // asks at once is one too many. The delay simply starts once the sheet
  // closes.
  const galleryReady =
    !loading &&
    !loadError &&
    items.length > 0 &&
    (isDesktop || view === "gallery") &&
    !showIntakeSheet &&
    // Nor behind the required passcode sheet: a Guest who has not been let in
    // yet has seen no photos to be delighted by, and cannot dismiss the nudge
    // without first dealing with the sheet under it.
    !passcodeRequired;
  useEffect(() => {
    if (!reviewUrl || !galleryReady || loadNudgeShown.current) return;
    const id = setTimeout(() => {
      if (loadNudgeShown.current || actionNudgeShown.current) return;
      loadNudgeShown.current = true;
      setNudge("load");
    }, LOAD_NUDGE_DELAY_MS);
    return () => clearTimeout(id);
  }, [reviewUrl, galleryReady, isDesktop]);

  const toggleLike = useCallback(
    /** `extraBump`: the Selection workspace keeps its own copy of the photo
     *  and its count. The gallery's own items are kept current either way. */
    (item: GuestMediaItem, extraBump?: (delta: number) => void) => {
      // A Guest who has not given their name is not signed in as anyone yet: a
      // like needs someone to belong to. Hold it, let the name prompt (always
      // up for such a Guest) take them through, and apply it when it is saved.
      if (likeWaitsForName(session)) {
        pendingLikeRef.current = { item, extraBump };
        return;
      }
      const wasLiked = liked.has(item._id);
      const bumpCount = (delta: number) => {
        setItems((prev) =>
          prev.map((m) => (m._id === item._id ? { ...m, likes_count: Math.max(0, (m.likes_count ?? 0) + delta) } : m)),
        );
        extraBump?.(delta);
      };
      const setLikedFlag = (on: boolean) =>
        setLiked((prev) => {
          const n = new Set(prev);
          if (on) n.add(item._id);
          else n.delete(item._id);
          return n;
        });

      // optimistic
      setLikedFlag(!wasLiked);
      bumpCount(wasLiked ? -1 : 1);

      (wasLiked ? unlikePhoto(uniqueIdentifier, item.media_id) : likePhoto(uniqueIdentifier, item.media_id)).catch((err) => {
        // revert
        setLikedFlag(wasLiked);
        bumpCount(wasLiked ? 1 : -1);
        if (err instanceof GuestAuthError) onReauth();
        else setToast(wasLiked ? "Could not remove your like. Please try again." : "Could not save your like. Please try again.");
      });
    },
    [liked, uniqueIdentifier, onReauth, session],
  );
  const toggleLikeRef = useRef(toggleLike);
  useEffect(() => {
    toggleLikeRef.current = toggleLike;
  }, [toggleLike]);

  const toggleSel = useCallback(
    (item: GuestMediaItem) => {
      // In select-all mode a tap subtracts from (or restores to) the scope;
      // otherwise it's the original additive set.
      if (selectAll) {
        setExcluded((prev) => {
          const n = new Set(prev);
          if (n.has(item._id)) n.delete(item._id);
          else n.add(item._id);
          return n;
        });
        return;
      }
      setSelected((prev) => {
        const n = new Set(prev);
        if (n.has(item._id)) n.delete(item._id);
        else n.add(item._id);
        return n;
      });
    },
    [selectAll],
  );
  /** Clears the select-all scope without leaving select mode. */
  const clearSelectAll = useCallback(() => {
    setSelectAll(false);
    setExcluded(new Set());
    setSelected(new Set());
  }, []);
  /** The single teardown point for selection — every tab, folder, Liked and
   *  nav handler routes through here, so the scope can't outlive its view. */
  const exitSelect = useCallback(() => {
    setSelectMode(false);
    setSelected(new Set());
    setSelectAll(false);
    setExcluded(new Set());
  }, []);
  const enterSelectWith = useCallback(
    (item: GuestMediaItem) => {
      // Belt to the hidden entry points' braces: never enter a mode whose only
      // action has been turned off.
      if (!canSelect) return;
      setSelectMode(true);
      setSelectAll(false);
      setExcluded(new Set());
      setSelected(new Set([item._id]));
    },
    [canSelect],
  );
  /** "Select all": enters select mode and takes the whole active scope in one
   *  gesture. A hand-built selection is discarded, which is conventional. */
  const selectAllInView = useCallback(() => {
    setSelectMode(true);
    setSelected(new Set());
    setExcluded(new Set());
    setSelectAll(true);
  }, []);

  /* ── collections (curators only; inert for everyone else) ──────────────
     Liked, for a curator, is the Selection workspace: its own feed, paging,
     selection and viewer. The gallery's own Liked view, and its loader, are
     never involved, so a curator going there changes nothing for anyone. */
  const [selectionOpen, setSelectionOpen] = useState(false);
  const selectionShown = curator && selectionOpen;
  const [workspaceEntry, setWorkspaceEntry] = useState<WorkspaceEntry & { seq: number }>({ segment: "liked", collectionId: null, seq: 0 });
  const [workspaceViewerOpen, setWorkspaceViewerOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [guestControlOpen, setGuestControlOpen] = useState(false);
  /** The Client tour: bumped by the profile's "Watch the tour". */
  const [tourReplay, setTourReplay] = useState(0);
  /** Bumped by the tour to unfold the chrome (the Liked step needs the nav). */
  const [tourUnfold, setTourUnfold] = useState(0);
  /** The Client tour is up: the review nudge waits until it is over. */
  const [tourRunning, setTourRunning] = useState(false);
  // Saved on the guest at sign-in; this browser's welcome-screen choice
  // until the session carries one.
  const deviceLang = useDeviceLang();
  const lang = tourLang(session.language ?? deviceLang);
  /** onReauth with a stable identity (EventFlow hands a fresh one every
   *  render), so the collections sheets never refetch on a parent re-render. */
  const reauth = useCallback(() => onReauthRef.current(), []);
  const workspaceIdsRef = useRef<string[]>([]);
  const onWorkspaceIds = useCallback((ids: string[]) => {
    workspaceIdsRef.current = ids;
  }, []);
  const col = useCollections({
    uid: uniqueIdentifier,
    bookingId,
    enabled: curator,
    caps,
    live: selectionShown,
    liveIdsRef: workspaceIdsRef,
    onReauth: reauth,
  });

  const likedRef = useRef(liked);
  useEffect(() => {
    likedRef.current = liked;
  }, [liked]);
  /** Show photos as liked or not, counts included: a bulk like, before (or
   *  without) the server's answer, and its rollback. */
  const applyLikes = useCallback((ids: readonly string[], on: boolean) => {
    const changing = new Set(ids.filter((id) => likedRef.current.has(id) !== on));
    if (!changing.size) return;
    setLiked((prev) => {
      const n = new Set(prev);
      for (const id of changing) {
        if (on) n.add(id);
        else n.delete(id);
      }
      return n;
    });
    setItems((prev) =>
      prev.map((m) => (changing.has(m._id) ? { ...m, likes_count: Math.max(0, (m.likes_count ?? 0) + (on ? 1 : -1)) } : m)),
    );
  }, []);
  const openReview = useCallback(() => setReviewOpen(true), []);
  const curatorActions = useCuratorActions({
    t,
    desktop: isDesktop,
    studio,
    uid: uniqueIdentifier,
    col,
    notify,
    liked,
    applyLikes,
    onReauth: reauth,
    // Only a Client can send, so only a Client's save toast offers Review.
    onReview: caps.canSend ? openReview : undefined,
  });
  const openSave = curatorActions.openSave;
  const openSaveFor = useCallback((item: GuestMediaItem) => openSave({ ids: [item._id] }), [openSave]);
  const membership = col.membership;
  const collectionsById = col.collectionsById;
  const attributionFor = useCallback(
    (item: GuestMediaItem) => attributionLine(membership.get(item._id), collectionsById),
    [membership, collectionsById],
  );
  // Which collections each loaded photo is in: one call per new page (only
  // the photos not known yet), so tiles, the Save sheet and the viewers'
  // attribution line all read from one map.
  const ensureMembership = col.ensureMembership;
  useEffect(() => {
    if (curator && displayed.length) void ensureMembership(displayed.map((m) => m._id));
  }, [curator, displayed, ensureMembership]);

  /**
   * Full access can change while this tab is open — the Studio can give it from
   * Access & Sharing, or take it back — and nothing pushes that to the browser.
   * So the tab asks when it comes back into view: on `visibilitychange` and on
   * `focus`, throttled to one check per ACCESS_RECHECK_MIN_INTERVAL_MS.
   *
   * The clock starts at mount because EventFlow has just read the session to
   * get here; without that seed, the first alt-tab after a page load would
   * repeat a call whose answer is seconds old.
   *
   * On a change the grid must actually reload: the media loader keys on the
   * VIEW (tab / folder / liked), not on auth, so the set of photos would not
   * widen or narrow on its own. This is the same treatment the passcode unlock
   * gets below, for the same reason — bump reloadKey rather than making
   * guest_type a dependency of a list that should stay about the view.
   *
   * Only a promotion is announced. Losing access is not news the Guest asked
   * for and not something a toast can soften, so the grid simply narrows.
   */
  const checkSessionRef = useRef<(opts: { returned: boolean; chips: boolean }) => Promise<void>>(async () => {});
  useEffect(() => {
    let cancelled = false;
    let lastCheckedAt = Date.now();
    let inFlight = false;

    /** `returned`: the Guest just came back to the page, which is throttled.
     *  Otherwise it is the page's own timer (the scan status, below). */
    const check = async ({ returned, chips }: { returned: boolean; chips: boolean }) => {
      if (cancelled || inFlight) return;
      if (returned && Date.now() - lastCheckedAt < ACCESS_RECHECK_MIN_INTERVAL_MS) return;
      lastCheckedAt = Date.now();
      inFlight = true;
      const wantsScan = scanWantedRef.current;
      try {
        // The face filter's chips ride along for the tab in view, with
        // `if_key`, so an unchanged bar costs a few bytes. With nothing to
        // refresh this is exactly the request it always was.
        const faceRefresh = chips ? faceRefreshRef.current() : null;
        const query = wantsScan ? withPhotoScan(faceRefresh?.query) : faceRefresh?.query;
        const { guest, friend_finder, face_filter, photo_scan, collections: collectionsBlock } = await getGuestSession(
          uniqueIdentifier,
          query ? { query } : undefined,
        );
        if (cancelled) return;
        faceRefresh?.apply(face_filter);
        // Before the guest_type guard below, like everything else that rides
        // along: that one returns early on the common no-change path.
        if (wantsScan) {
          const scan = parsePhotoScan(photo_scan);
          setPhotoScan(scan);
          if (shouldSearchAgain(scan, { returned, sinceLastSearchMs: Date.now() - lastSearchAtRef.current })) {
            backgroundSearchRef.current = true;
            setSearchKey((k) => k + 1);
          }
        }
        // Same free ride for the profile face: one found (or replaced after a
        // rescan) since this tab last looked shows up here.
        if (profileFaceServed(guest) && guest.profile_face_url !== sessionRef.current.profile_face_url) {
          onSessionChangeRef.current({ profile_face_url: guest.profile_face_url ?? null });
        }
        // Free ride on a request that was already being made: this is what
        // keeps the friends card's "N want to add you" badge current after the
        // Guest has been away in another tab. Applied BEFORE the guest_type
        // guard below, which returns early on the common no-change path.
        if (friend_finder) onFriendFinderChangeRef.current(friend_finder);
        // Collections ride along too: the switch, and this guest's own access
        // (a Client may have made them an editor, or stopped them, since the
        // page loaded). A change ends any selection made under the old one.
        onCollectionsChangeRef.current(collectionsBlock ?? null);
        if (
          guest.can_edit_collections !== sessionRef.current.can_edit_collections ||
          guest.is_client !== sessionRef.current.is_client
        ) {
          onSessionChangeRef.current({
            can_edit_collections: guest.can_edit_collections,
            is_client: guest.is_client,
            client_role: guest.client_role,
          });
          exitSelect();
        }
        if (guest.guest_type === guestTypeRef.current) return;
        const promoted = guest.guest_type === "host";
        onSessionChangeRef.current({ guest_type: guest.guest_type });
        // A selection made under the old access no longer describes a view the
        // Guest can act on, so it goes rather than silently changing meaning.
        exitSelect();
        setPasscodeOpen(false);
        setReloadKey((k) => k + 1);
        if (promoted) setToast("Full gallery unlocked");
      } catch (err) {
        if (cancelled) return;
        // The token expired while the tab sat in the background — the same
        // re-auth path every other guest call takes.
        if (err instanceof GuestAuthError) onReauthRef.current();
        // Anything else (offline, a blip) is ignored: this is a background
        // refresh the Guest never asked for, and the next focus retries it.
      } finally {
        inFlight = false;
        if (wantsScan && !cancelled) setScanChecks((n) => n + 1);
      }
    };
    checkSessionRef.current = check;

    const onVisibility = () => {
      if (document.visibilityState === "visible") void check({ returned: true, chips: true });
    };
    const onFocus = () => void check({ returned: true, chips: true });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
    };
  }, [uniqueIdentifier, exitSelect]);

  /**
   * Where the scanning stands: asked once this visit's search has answered,
   * then every SCAN_CHECK_MS while photos are still being scanned, and never
   * again once they are all in. A hidden tab does not ask; the Guest coming
   * back to it does (above).
   */
  useEffect(() => {
    if (!scanWanted) return;
    const first = scanChecks === 0;
    if (!first && !stillFinding) return;
    const id = window.setTimeout(
      () => {
        if (!first && document.visibilityState !== "visible") return;
        // The chips are being fetched right now on the first one.
        void checkSessionRef.current({ returned: false, chips: !first });
      },
      first ? 0 : SCAN_CHECK_MS,
    );
    return () => window.clearTimeout(id);
  }, [scanWanted, stillFinding, scanChecks]);

  /**
   * Mints archive (unwatermarked) download URLs, chunked at the endpoint's
   * 500-id ceiling. Passed to the engine rather than called by it, so the
   * engines stay free of any notion of a tier.
   *
   * A chunk that fails is logged and skipped rather than failing the run: the
   * items it covered fall back to their web copies and are reported as
   * degraded, which is exactly what happens to a photo with no archive object.
   */
  const resolveArchiveUrls = useCallback<ArchiveUrlResolver>(
    async (items, signal) => {
      const resolved = new Map<string, { url: string; name?: string }>();
      const CHUNK = 500;
      for (let i = 0; i < items.length; i += CHUNK) {
        if (signal.aborted) break;
        const chunk = items.slice(i, i + CHUNK);
        try {
          const rows = await getArchiveDownloadUrls(
            uniqueIdentifier,
            bookingId,
            chunk.map((item) => item.mediaId),
          );
          for (const row of rows) resolved.set(row.media_id, { url: row.url, name: row.filename });
        } catch (err) {
          if (err instanceof GuestAuthError) throw err;
          console.warn("[download] archive URL chunk failed", err);
        }
      }
      return resolved;
    },
    [uniqueIdentifier, bookingId],
  );


  // The photo a single save is for, recorded (already finished) once that save
  // succeeds or fails. Closing the save sheet without saving records nothing.
  const pendingSingleId = useRef<string | undefined>(undefined);
  const recordSingle = (outcome: DownloadSessionOutcome) => {
    const id = pendingSingleId.current;
    pendingSingleId.current = undefined;
    if (id) recordDownloadSession(uniqueIdentifier, bookingId, "single", [id], outcome).catch(() => {});
  };

  // The post-download review nudge. The modal owns the run now, so the nudge
  // fires off its outcome rather than off a resolved promise — and only when
  // photos actually landed, so a cancelled or wholly-failed run doesn't ask the
  // guest for a review.
  const downloadSaved = downloadFlow.state.result?.saved ?? 0;
  const downloadFinished = downloadFlow.state.phase === "finished";
  useEffect(() => {
    if (downloadFinished && downloadSaved > 0) triggerNudge("download");
  }, [downloadFinished, downloadSaved, triggerNudge]);

  /** One photo's archive URL, for the lightbox's tier choice. Null when the
   *  server declines or the photo has no archive object — the caller falls back
   *  to the web copy rather than failing. */
  const resolveOneArchiveUrl = useCallback(
    async (mediaId: string) => {
      try {
        const rows = await getArchiveDownloadUrls(uniqueIdentifier, bookingId, [mediaId]);
        const row = rows[0];
        return row ? { url: row.url, filename: row.filename } : null;
      } catch (err) {
        if (err instanceof GuestAuthError) onReauth();
        else console.warn("[download] archive URL failed", err);
        return null;
      }
    },
    [uniqueIdentifier, bookingId, onReauth],
  );

  /** Open the download pre-flight. Every bulk download in this gallery goes
   *  through here; the modal owns the plan, the tier, progress and cancelling. */
  const startDownload = useCallback(
    (
      baseName: string,
      resolveSources: (signal: AbortSignal) => Promise<PlanSource[]>,
      sessionType: DownloadSessionType = "multi_select",
    ) => {
      if (zipping) return;
      bulkSessions.startsAs(sessionType);
      setToast(null);
      // Close the photo viewer first. The pre-flight is a full-attention
      // surface that stays up for the whole run, so leaving a viewer mounted
      // underneath it means cancelling the download drops the guest back into a
      // preview they had forgotten was open.
      closeViewer();
      void downloadFlow.start({
        bookingId,
        baseName,
        resolveSources,
        archiveAccess,
        resolveArchiveUrls,
      });
    },
    [zipping, downloadFlow, bulkSessions, bookingId, archiveAccess, resolveArchiveUrls, closeViewer],
  );

  /**
   * Every single-photo save in this gallery — the per-tile hover button, the
   * lightbox chip, and a one-item selection — goes through here, so all three
   * offer the same quality choice (and skip it identically when the photo has
   * no unwatermarked copy, or this guest isn't entitled to one).
   *
   * `archiveAccess` already folds in the studio's `allow_download` and
   * `archive_download_access`, so there is no separate preference check here.
   */
  const singleDownload = useSinglePhotoDownload({
    archiveAccess,
    resolveArchiveUrl: resolveOneArchiveUrl,
    // An iPhone saves through the share sheet (or a press-and-hold view), not
    // a download, so the wording follows the mode the hook reports.
    onStart: (mode) =>
      setToast(mode === "download" ? "Downloading 1 photo…" : mode === "share" ? "Getting your photo ready…" : null),
    onDone: (mode) => {
      recordSingle({ status: "success" });
      // The press-and-hold view is still open and says what to do next.
      setToast(mode === "download" ? "Download started" : mode === "share" ? "Photo saved" : null);
      if (mode !== "hold") triggerNudge("download");
    },
    // The photo saved, just not at the tier they picked. Said out loud rather
    // than left to look like a successful full-size download.
    onFellBack: (mode) => {
      recordSingle({ status: "success" });
      setToast(
        mode === "hold"
          ? "Full-size copy unavailable — showing the web version"
          : "Full-size copy unavailable — saved the web version",
      );
      if (mode !== "hold") triggerNudge("download");
    },
    // Closed the save sheet without saving: not a failure, nothing to say.
    onDismissed: () => setToast(null),
    // The page couldn't read the photo, so it went to the browser's own
    // download manager or onto the screen for a long-press save. The guest is
    // told where to look; the team still hears about it.
    onRecovered: (err, _mode, via) => {
      recordSingle({ status: "success" });
      setToast(via === "native" ? "Downloading with your browser — check your notifications" : null);
      if (via === "native") triggerNudge("download");
      reportFailure({
        kind: "single",
        stage: "save",
        error: describeError(err),
        url: failedPhotoUrl(err),
        method: via === "native" ? "in-page download, then browser download manager" : "in-page download, then press and hold",
        recovered: true,
      });
    },
    onError: (err, mode) => {
      recordSingle({ status: "failed", failureReason: describeError(err) || "Download failed" });
      setToast("Download failed — please try again");
      reportFailure({
        kind: "single",
        stage: "save",
        error: describeError(err),
        url: failedPhotoUrl(err),
        method: mode === "share" ? "share sheet" : mode === "hold" ? "press and hold" : "browser download",
      });
    },
  });

  const downloadOne = useCallback(
    (item: GuestMediaItem) => {
      pendingSingleId.current = item.media_id;
      singleDownload.request({
        mediaId: item.media_id,
        url: item.url,
        archiveVariant: item.archive_variant ?? null,
      });
    },
    [singleDownload],
  );
  /** `downloadOne` behind the required visit — what the grid tile, the
   *  lightbox chip and every other single-photo entry point call. The
   *  ungated one above is for code already past the gate (a one-photo
   *  selection, inside `downloadSelected`). */
  const requestDownloadOne = useCallback(
    (item: GuestMediaItem) => withVisitGate(() => downloadOne(item)),
    [withVisitGate, downloadOne],
  );
  /** The native share sheet for one photo, from a tile's menu. The same call
   *  the viewer's Share chip makes (`shareImage`), with the same toasts. */
  const shareOne = useCallback(
    async (item: GuestMediaItem) => {
      const r = await shareImage(item.url, event.event_name);
      if (r === "copied") setToast("Link copied");
      else if (r === "failed") setToast("Couldn’t share");
    },
    [event.event_name],
  );

  /** One media row as the download planner wants it. `folderName` comes from the
   *  media document (via the folder registry), never from whatever folder view
   *  happened to be open — a selection can span custom folders, and the
   *  `directory` engine mirrors these as subdirectories. */
  const toPlanSource = useCallback(
    (m: GuestMediaItem): PlanSource => ({
      mediaId: m.media_id,
      url: m.url,
      name: nameFromUrl(m.url),
      folderName: folderNameOf(m, folders),
      bytes: m.size ?? 0,
      archiveVariant: m.archive_variant ?? null,
      archiveBytes: m.archive_size ?? null,
    }),
    [folders],
  );

  /** The select bar's Download, behind the required visit. Dismissing the
   *  visit sheet leaves the selection exactly as it was. */
  function downloadSelected() {
    withVisitGate(downloadSelectedNow);
  }

  function downloadSelectedNow() {
    // Select-all with pages still unfetched: walk the same scope the grid is
    // showing and subtract the exclusions, so photos infinite scroll never
    // reached are included. `hasMore` guarantees at least a full page is
    // loaded, so this branch can never resolve to the single-photo case below.
    if (selectAll && hasMore) {
      const name = nameForScope(selectedCount);
      const excludedIds = excluded;
      const scope = currentScope();
      exitSelect();
      const groupIds = feedView ? activeFeedRef.current?.allIds : undefined;
      startDownload(name, async (signal) => {
        const all = await fetchPlanSources(scope, signal, groupIds);
        return excludedIds.size ? all.filter((e) => !excludedIds.has(e._id)) : all;
      });
      return;
    }

    // Everything in scope is already loaded (or this is a hand-built
    // selection), so resolve it locally — no pagination walk needed.
    const chosen = selectAll
      ? displayed.filter((i) => !excluded.has(i._id))
      : displayed.filter((i) => selected.has(i._id));
    if (!chosen.length) return;
    // One photo → a straight download, no bulk pre-flight: it works on every
    // browser at any size, so there is nothing to warn about. It still gets the
    // quality choice, via the same path the tile and lightbox use.
    if (chosen.length === 1) {
      const only = chosen[0];
      exitSelect();
      downloadOne(only);
      return;
    }
    const sources = chosen.map(toPlanSource);
    exitSelect();
    startDownload(nameForScope(sources.length), async () => sources);
  }

  /**
   * Paginate the guest media API into plan sources. `_id` rides along so a
   * select-all download can drop its exclusions without a second request.
   *
   * This walk now runs BEFORE the modal shows its plan rather than after the
   * save picker opens: the pre-flight has to state an exact size, and resolving
   * first is also what keeps the picker inside the confirm click's user
   * activation (see useDownloadFlow).
   */
  const fetchPlanSources = useCallback(
    async (
      scope: MediaScope,
      signal?: AbortSignal,
      /**
       * Restrict the walk to these media ids instead of the Guest's whole
       * matched set. Only My People passes it, so it can download its own feed
       * through the identical mechanism rather than a second one. Omitted
       * everywhere else, which is byte-for-byte the previous behaviour.
       */
      idsOverride?: string[],
    ): Promise<(PlanSource & { _id: string })[]> => {
      const entries: (PlanSource & { _id: string })[] = [];
      const seen = new Set<string>();
      const PAGE_SIZE = 500;
      for (let skip = 0; ; skip += PAGE_SIZE) {
        // Cancelling during the walk stops it here rather than after every
        // page of a large gallery has been requested.
        if (signal?.aborted) break;
        const res = await getGuestMedia(
          uniqueIdentifier,
          bookingId,
          {
            mine: scope.mine,
            onlyLiked: scope.onlyLiked,
            customFolderId: scope.customFolderId,
            faceFilter: scope.faceFilter,
            skip,
            limit: PAGE_SIZE,
          },
          idsOverride ?? mediaIds ?? [],
        );
        const media = res.media ?? [];
        for (const m of media) {
          if (seen.has(m._id)) continue;
          seen.add(m._id);
          entries.push({ _id: m._id, ...toPlanSource(m) });
        }
        // Stop on an empty or short page only — don't trust `total` for stopping;
        // the API may report a capped total (e.g. 1000) even when more media exists.
        if (media.length === 0 || media.length < PAGE_SIZE) break;
      }
      return entries;
    },
    [uniqueIdentifier, bookingId, mediaIds, toPlanSource],
  );

  /** The scope of what the grid is currently showing. Liked wins over tab and
   *  folder; a folder pill narrows within the active tab; otherwise the tab
   *  alone decides. `mine` must stay falsy (not the string "false") for a
   *  non-host "All" request, or the backend's Highlights path is skipped —
   *  `getGuestMedia` drops a falsy `mine` rather than sending mine=false. */
  const currentScope = useCallback((): MediaScope => {
    if (likedView) return { onlyLiked: true };
    // My People is a subset of My Photos — the same `mine=true` request, with
    // the feed's own id list passed alongside it (see `downloadGalleryZip`).
    // No folder ever narrows it: the feed is grouped by who is in each photo,
    // and the folder pills are hidden while it is showing.
    if (effTab === "group") return { mine: true };
    // The face filter walks its own id list (see `downloadGalleryZipNow`):
    // My Photos stays `mine`, so the server keeps only the viewer's photos; a
    // host's All Photos and Highlights send `faceFilter`, which keeps them in
    // the booking and the public folders respectively. No folder narrows it: a
    // chip resets the folder to All, and picking a pill clears the chips.
    if (faceActive) return faceScope === "mine" ? { mine: true } : { faceFilter: true };
    const mine = effTab === "mine";
    return folder === ALL ? { mine } : { mine, customFolderId: folder };
  }, [likedView, effTab, folder, faceActive, faceScope]);

  /** Base name for the active view's download, naming the scope and the count.
   *  The engines append ".zip" (or " - part i of n.zip"). */
  const nameForScope = useCallback(
    (count: number) => {
      const base = (event.event_name || "gallery").trim() || "gallery";
      const n = `(${count.toLocaleString("en-IN")} photo${count === 1 ? "" : "s"})`;
      if (likedView) return `${base} - liked ${n}`;
      if (effTab === "group") {
        // The face filter narrows what "all" means here, and the file should
        // say so rather than look like the whole group.
        return activeFeedRef.current?.filtered ? `${base} - my people (filtered) ${n}` : `${base} - my people ${n}`;
      }
      // Filtered by face: the file says so, and which tab it came from.
      if (faceActive) return `${base} - ${faceScope === "all" ? "all photos" : faceScope === "public" ? "highlights" : "my photos"} (filtered) ${n}`;
      if (folder !== ALL) {
        const folderName = folders.find((f) => f._id === folder)?.name?.trim() || "folder";
        return `${base} - ${folderName} ${n}`;
      }
      return `${base} ${n}`;
    },
    [event.event_name, likedView, folder, folders, effTab, faceActive, faceScope],
  );

  // Gallery header "Download": the whole active view. This used to fall through
  // to an unscoped { mine: false } whenever the folder pill was on All, so My
  // Photos + All quietly zipped the entire gallery; `currentScope` is now the
  // single source of truth for both this and the select-all download.
  const downloadGalleryZipNow = useCallback(() => {
    const scope = currentScope();
    // A feed (My People, or the face filter) passes its OWN id list into the
    // same planner every other view uses. `allIds` is the feed in order, so
    // the ZIP holds exactly the photos the tab is showing and nothing else.
    const groupIds = feedView ? activeFeedRef.current?.allIds : undefined;
    startDownload(nameForScope(totalForView), (signal) => fetchPlanSources(scope, signal, groupIds), "download_all");
    // `feedView` replaces `effTab` here: it is what decides whether a feed's
    // id list is passed, and `currentScope`/`nameForScope` already carry the
    // tab itself.
  }, [startDownload, fetchPlanSources, currentScope, nameForScope, totalForView, feedView]);
  /** Download all, behind the required visit (phone menu and laptop row). */
  const downloadGalleryZip = useCallback(
    () => withVisitGate(downloadGalleryZipNow),
    [withVisitGate, downloadGalleryZipNow],
  );

  // Studio-CTA engagement tracking. Fire-and-forget so it can never block the
  // link's navigation (both CTAs open an external page in a new tab).
  const onReviewClick = useCallback(() => {
    catchGuestBehavior(uniqueIdentifier, { review_button_clicked: true }).catch((e) =>
      console.warn("[catchGuestBehavior] review failed", e),
    );
  }, [uniqueIdentifier]);
  /** What the curator bar acts on: the photos in hand or, for a select-all
   *  with pages still unfetched, the same scope walk the bulk download makes. */
  const selectionKnown = !(selectAll && hasMore);
  const selectionTarget = (): BulkTarget => {
    if (selectAll && hasMore) {
      const excludedIds = excluded;
      const scope = currentScope();
      const groupIds = feedView ? activeFeedRef.current?.allIds : undefined;
      return {
        count: selectedCount,
        resolve: async (signal) =>
          (await fetchPlanSources(scope, signal, groupIds)).map((e) => e._id).filter((id) => !excludedIds.has(id)),
      };
    }
    return { ids: displayed.filter((i) => isSelected(i._id)).map((i) => i._id) };
  };
  /** Into the Selection workspace, at a given place. A curator's way in is the
   *  Liked tab (the bottom nav on a phone, Liked in the laptop's control row).
   *  Remounted, so it starts there. */
  const openSelection = (entry: WorkspaceEntry) => {
    setWorkspaceEntry((e) => ({ ...entry, seq: e.seq + 1 }));
    setSelectionOpen(true);
    exitSelect();
    setView("gallery");
    if (isDesktop) gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const onContactClick = useCallback(() => {
    catchGuestBehavior(uniqueIdentifier, { contact_button_clicked: true }).catch((e) =>
      console.warn("[catchGuestBehavior] contact failed", e),
    );
  }, [uniqueIdentifier]);

  const onShare = useCallback(() => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const nav = typeof navigator !== "undefined" ? navigator : undefined;
    if (nav?.share) {
      nav.share({ url, title: event.event_name }).catch(() => {});
      return;
    }
    nav?.clipboard
      ?.writeText(url)
      .then(() => setToast("Link copied"))
      .catch(() => setToast("Couldn’t share"));
  }, [event.event_name]);

  /* Desktop keyboard: Cmd/Ctrl+A takes the whole scope, Escape leaves select
     mode. Bound to `window` rather than the gallery container on purpose — a
     plain div receives no keydown unless it holds focus, so a container-scoped
     listener would silently never fire. The overlay guard below is what keeps
     these from acting behind the PhotoViewer, PasscodeSheet, ProfileSheet or
     IntakeSheet, and the target check keeps them out of text fields. */
  /** The passcode sheet is up — opened deliberately, or held open because this
   *  Guest cannot see anything without it. The intake sheet always comes first,
   *  so a Guest is never asked for a name and a passcode at once. */
  const passcodeSheetOpen = passcodeOpen || (passcodeRequired && !showIntakeSheet);
  /** The lounge's own modals and gates. */
  const overlayOpen =
    viewerIndex != null ||
    passcodeSheetOpen ||
    profileOpen ||
    showIntakeSheet ||
    visitGateOpen ||
    curatorActions.saveOpen ||
    reviewOpen ||
    guestControlOpen;
  useEffect(() => {
    if (!isDesktop) return;
    const onKey = (e: KeyboardEvent) => {
      if (overlayOpen) return;
      const el = e.target as HTMLElement | null;
      if (el?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? "")) return;
      if (e.key === "Escape" && selectMode) {
        exitSelect();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === "a" || e.key === "A") && selectMode) {
        e.preventDefault(); // otherwise the browser selects the page's text
        selectAllInView();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isDesktop, overlayOpen, selectMode, exitSelect, selectAllInView]);

  const gridSectionRef = useRef<HTMLDivElement>(null);
  const desktopScrollRef = useRef<HTMLDivElement>(null);
  const mastheadSentinelRef = useRef<HTMLDivElement>(null);
  const controlRowRef = useRef<HTMLDivElement>(null);
  /** Home and Gallery are mutually exclusive on mobile, so one ref serves
   *  whichever tab's scroll container is mounted. */
  const mobileScrollRef = useRef<HTMLDivElement>(null);
  const [showTopName, setShowTopName] = useState(false);

  // The grid's scroll-margin has to equal the PINNED control row's real height,
  // or scrollIntoView tucks the first photo row under it (too small) or leaves
  // a gap (too large). Measured rather than hard-coded so it can't drift as the
  // row's contents/fonts change. The observer's initial callback seeds it.
  const [controlRowH, setControlRowH] = useState(60);
  useEffect(() => {
    if (!isDesktop) return;
    const el = controlRowRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setControlRowH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [isDesktop]);

  // Fades the host/event name into the desktop top bar once the cover
  // masthead has scrolled past it. Re-attaches when the desktop shell (re)mounts
  // — its refs only exist while `isDesktop` is true.
  useEffect(() => {
    if (!isDesktop) return;
    const root = desktopScrollRef.current;
    const target = mastheadSentinelRef.current;
    if (!root || !target) return;
    const io = new IntersectionObserver(([entry]) => setShowTopName(!entry.isIntersecting), {
      root,
      rootMargin: "-64px 0px 0px 0px",
      threshold: 0,
    });
    io.observe(target);
    return () => io.disconnect();
  }, [isDesktop]);

  /* The gallery folds its chrome away while the guest scrolls down (see
     gallery/collapseOnScroll.ts). On a phone: the top bar, the pills, the face
     bar and the bottom nav, and select mode drops the nav outright, since the
     action bar takes its place. On a laptop: the top bar, and the pills and
     face bar under the pinned control row. Only on the grid itself: Home and
     the curator's Selection workspace keep their chrome. */
  const mobileGridShown = !isDesktop && view === "gallery" && !selectionShown;
  const desktopGridShown = isDesktop && !selectionShown;
  const fold = useScrollCollapse(`${isDesktop}|${view}|${tab}|${folder}|${likedView}|${selectMode}|${selectionShown}|${tourUnfold}`);
  const chromeFolded = mobileGridShown && fold.collapsed;
  const navHidden = mobileGridShown && (fold.collapsed || selectMode);
  const desktopFolded = desktopGridShown && fold.collapsed;

  // Desktop's whole page scrolls in one container (the cover flows into the
  // grid), so infinite scroll hangs off that container — not the grid element.
  const onDesktopScroll = (e: React.UIEvent<HTMLDivElement>) => {
    // The Selection workspace pages its own feed off this same scroller.
    if (selectionShown) return;
    const el = e.currentTarget;
    // The fold counts from the top of the grid, where the control row's own
    // place in the page has scrolled away: nothing folds over the cover.
    const grid = gridSectionRef.current;
    if (grid) fold.onScroll(el, grid.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop);
    // Not while the face filter is replacing the set: a page of the old view
    // would land on the new one.
    if (hasMore && !loadingMore && !refreshing && el.scrollTop + el.clientHeight >= el.scrollHeight - 600) loadMore();
  };

  /** A tap on the face filter bar. The grid is about to show a different set,
   *  so a selection made on the old one goes, and a folder pill with it: the
   *  filter covers the whole tab, so All is the pill lit while it does. */
  const faceToggle = face.toggle;
  const faceClear = face.clear;
  const onFaceToggle = useCallback(
    (id: string) => {
      exitSelect();
      setFolder(ALL);
      faceToggle(id);
    },
    [exitSelect, faceToggle],
  );
  const onFaceClear = useCallback(() => {
    exitSelect();
    faceClear();
  }, [exitSelect, faceClear]);
  /** The open box's button: every pick in it at once, so the grid reloads one
   *  time, after the box has closed, not once per tap under it. */
  const faceSelect = face.select;
  const onFaceApply = useCallback(
    (ids: string[]) => {
      exitSelect();
      setFolder(ALL);
      faceSelect(ids);
    },
    [exitSelect, faceSelect],
  );
  const faceBar = face.faces ? (
    <FaceFilterBar
      t={t}
      faces={face.faces}
      selected={face.selected}
      onToggle={onFaceToggle}
      onApply={onFaceApply}
      onClear={onFaceClear}
      desktop={isDesktop}
    />
  ) : null;

  /** The single teardown for My People's pager. Any view change invalidates the
   *  cursor and the per-item bucket map, so they go together, always. */
  const resetGroupPaging = useCallback(() => {
    setGroupCursor(null);
    setItemBuckets([]);
  }, []);

  function gotoGallery(nextTab: GalleryTab) {
    setSelectionOpen(false);
    setTab(nextTab);
    setFolder(ALL);
    setLikedView(false);
    resetGroupPaging();
    exitSelect();
    setView("gallery");
    gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** The photos a later search found, put on screen. */
  const showFoundPhotos = () => {
    if (!foundIds) return;
    setMediaIds(foundIds);
    setFoundIds(null);
    // A face selection was answered from the old set.
    if (faceActive) onFaceClear();
    gotoGallery("mine");
  };
  const scanNotice =
    onMyPhotos && (foundCount > 0 || stillFinding) ? (
      <ScanNotice t={t} count={foundCount} shownCount={mediaIds?.length ?? 0} onShow={showFoundPhotos} />
    ) : null;

  const navActive = view === "home" ? "home" : likedView || selectionShown ? "liked" : "gallery";

  const goHome = () => {
    setView("home");
    exitSelect();
  };
  const goGallery = () => {
    setSelectionOpen(false);
    setLikedView(false);
    // Symmetric with goLiked: the result set changes in BOTH directions, so a
    // cursor and bucket map from before Liked describe nothing on screen.
    resetGroupPaging();
    exitSelect(); // peer of goLiked/goHome — leaving Liked changes the result set
    setView("gallery");
  };
  const goLiked = () => {
    if (curator) {
      openSelection({ segment: "liked", collectionId: null });
      return;
    }
    setLikedView(true);
    // Liked is its own result set, so whatever My People had paged no longer
    // describes what is on screen.
    resetGroupPaging();
    exitSelect();
    setView("gallery");
  };
  /* Desktop control-row handlers. Liked, the folder pills and the My/All
     switcher are mutually exclusive filters, so each one clears the others —
     `onlyLiked` and a folder id must never go to the API together. Every one
     of them also returns the grid to its starting position under the pinned
     control row, so changing a filter never leaves you mid-scroll in a
     shorter result set. */
  const scrollToGridTop = () => {
    gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const desktopSelectLiked = () => {
    if (curator) {
      openSelection({ segment: "liked", collectionId: null });
      return;
    }
    setLikedView(true);
    setFolder(ALL);
    resetGroupPaging();
    exitSelect();
    scrollToGridTop();
  };
  const desktopSelectFolder = (f: string) => {
    // The pills stay up under a face filter (with All lit: the filter covers
    // the whole tab). Picking one goes back to browsing by folder.
    if (faceActive) faceClear();
    setSelectionOpen(false);
    setFolder(f);
    setLikedView(false);
    exitSelect();
    scrollToGridTop();
  };
  const desktopSetTab = (k: GalleryTab) => {
    setSelectionOpen(false);
    setTab(k);
    setFolder(ALL);
    setLikedView(false);
    resetGroupPaging();
    exitSelect();
    scrollToGridTop();
  };
  /** Top-bar identity → back to the cover. Pure scroll; no reload, no refetch. */
  const resetToTop = () => {
    desktopScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };
  /** Same, for whichever mobile tab's scroll container is currently mounted. */
  const resetMobileToTop = () => {
    mobileScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  /**
   * The cover's one sentence, and what tapping it does. Both covers render this
   * same object — see `lib/welcome-band.ts` for the copy table.
   *
   * `matchCount` is deliberately `mediaIds?.length ?? null`, NOT `?? 0`: null
   * means the face search has not answered yet, and the band says "Finding your
   * photos…" instead of flashing "No matches yet" at a Guest who is in forty of
   * them. `accessibleCount` falls back to the booking's own photo_count for an
   * unlocked Guest, so the number is there on first paint rather than after the
   * All view loads.
   */
  const welcomeBand = resolveWelcomeBand({
    faceSearchOn,
    hasSelfie,
    // None found while photos are still being scanned is not "none" yet.
    matchCount: stillFinding && !mediaIds?.length ? null : (mediaIds?.length ?? null),
    unlocked,
    hasPublicPhotos,
    accessibleCount: allCount ?? (unlocked ? event.photo_count ?? null : null),
    guestName: session.name,
  });

  /** Run whatever the band offers. The covers stay ignorant of tabs, sheets and
   *  the scan flow; this is the only place the mapping lives. */
  const onBandAction = () => {
    switch (welcomeBand.action) {
      case "scan":
        onRescan();
        return;
      case "passcode":
        setPasscodeOpen(true);
        return;
      case "mine":
      case "all":
        gotoGallery(welcomeBand.action);
    }
  };

  const date = formatDate(event.event_date);

  /**
   * Stop the DOCUMENT itself from scrolling while the lounge is on screen.
   *
   * This is the top bar drifting on a phone, and it is not a positioning bug.
   * The shell is `100dvh` and its inner column is what scrolls, so in principle
   * nothing moves — but on iOS Safari a scroll gesture that reaches the
   * document retracts the URL bar, `dvh` is defined to follow it, and the whole
   * shell reflows mid-gesture. The top bar slides up, the fixed bottom nav
   * lags, and it happens on some flicks and not others, which is exactly how it
   * was reported.
   *
   * Pinning `html`/`body` means the document has nothing to scroll, so the URL
   * bar never retracts, so `dvh` never changes. `overscroll-behavior: none`
   * kills the rubber-band that would otherwise still reach the document at the
   * ends of the inner scroller.
   *
   * Restored on unmount — the marketing pages and the dashboard share this
   * document and must go on scrolling normally. Saved and put back rather than
   * cleared, so a modal that had already locked the body is not unlocked by the
   * gallery closing underneath it.
   */
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prev = {
      htmlOverflow: html.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overflow = "hidden";
    body.style.overscrollBehavior = "none";
    return () => {
      html.style.overflow = prev.htmlOverflow;
      html.style.overscrollBehavior = prev.htmlOverscroll;
      body.style.overflow = prev.bodyOverflow;
      body.style.overscrollBehavior = prev.bodyOverscroll;
    };
  }, []);

  /** The toast rises over whichever viewer is open, and over the
   *  collections sheets, which sit above the viewer. */
  const anyViewerOpen = viewerIndex != null || (selectionShown && workspaceViewerOpen);
  const collectionsSheetOpen = curatorActions.saveOpen || reviewOpen || guestControlOpen;

  /* ── render ───────────────────────────────────────────────────────────── */

  return (
    <div className="relative flex h-[100dvh] flex-col overflow-hidden" style={{ background: t.bg, fontFamily: t.font, color: t.text }}>
      {/* ── DESKTOP: sticky top bar + one continuous scroll ──────────────── */}
      {isDesktop && (
      <div className="flex min-h-0 flex-1 flex-col">
        <Collapse open={!desktopFolded}>
        <TopBar
          t={t}
          event={event}
          hasStudio={hasStudio}
          showName={showTopName}
          reviewUrl={reviewUrl}
          contactUrl={contactUrl}
          onReviewClick={onReviewClick}
          onContactClick={onContactClick}
          onShare={onShare}
          onOpenProfile={() => setProfileOpen(true)}
          onResetToTop={resetToTop}
          guestName={session.name}
          photoUrl={photoUrl}
        />
        </Collapse>
        <div ref={desktopScrollRef} onScroll={onDesktopScroll} className="min-h-0 flex-1 overflow-y-auto" style={{ scrollbarWidth: "none" }}>
          <DesktopCover
            t={t}
            event={event}
            branding={branding}
            band={welcomeBand}
            onBandAction={onBandAction}
            onScrollToGrid={() => gridSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
            date={date}
          />
          <div ref={mastheadSentinelRef} />

          {/* The friends card used to sit here, between the cover and the
              grid's controls. It is gone: it repeated what the My People tab
              says, and on the tab itself it appeared a second time above the
              photos. Everything it offered now lives on that tab — which is
              there whenever the feature is live, answered or not, so nothing
              is lost. The undecided guest is asked the preference on their
              first visit to that tab, and nowhere else. */}

          <StickyControlRow
            rowRef={controlRowRef}
            t={t}
            unlocked={unlocked}
            tab={tab}
            setTab={desktopSetTab}
            showMine={faceSearchOn}
            showGroup={showPeopleTab}
            showFolders={!groupView && !selectionShown}
            onOpenPrivate={() => setPasscodeOpen(true)}
            folders={folders}
            folderCounts={folderCounts}
            folder={folder}
            setFolder={desktopSelectFolder}
            likedView={likedView || selectionShown}
            onSelectLiked={desktopSelectLiked}
            selectMode={selectMode}
            // In Selection the workspace has its own Select and its own scope.
            canSelect={canSelect && !selectionShown}
            onToggleSelectMode={() => (selectMode ? exitSelect() : setSelectMode(true))}
            selectAll={selectAll}
            onSelectAll={selectAllInView}
            onClearSelectAll={clearSelectAll}
            selectionHint={selectionHint}
            scopeTotal={totalForView}
            canDownloadAll={canDownloadAll && !selectionShown}
            zipping={zipping}
            onDownloadAll={downloadGalleryZip}
            downloadCount={totalForView}
            allCount={allCount ?? undefined}
            pendingCount={friendFinder?.pending_count ?? 0}
            // Pinned with the row, so it stays put over the photos and comes
            // back on the first scroll up. Not in the Selection workspace.
            faceBar={selectionShown ? null : faceBar}
            folded={desktopFolded}
          />

          {/* scrollMarginTop = the measured pinned control-row height, so
              scrollIntoView lands the first grid row flush beneath it. */}
          <div ref={gridSectionRef} className="mx-auto w-full max-w-[1440px] px-8 pb-16 pt-6" style={{ scrollMarginTop: controlRowH }}>
            {selectionShown ? (
              <SelectionWorkspace
                key={workspaceEntry.seq}
                entry={workspaceEntry}
                t={t}
                desktop={true}
                uid={uniqueIdentifier}
                bookingId={bookingId}
                studio={studio}
                eventName={event.event_name ?? ""}
                col={col}
                folders={folders}
                liked={liked}
                toggleLike={toggleLike}
                applyLikes={applyLikes}
                seedLikes={seedLikes}
                canDownload={canDownload}
                onDownloadOne={requestDownloadOne}
                onShare={shareOne}
                onBulkDownload={(name, resolve) => withVisitGate(() => startDownload(name, resolve))}
                toPlanSource={toPlanSource}
                notify={notify}
                onReauth={reauth}
                scrollRef={desktopScrollRef}
                stickyTop={controlRowH}
                contactUrl={contactUrl}
                onReview={() => setReviewOpen(true)}
                onViewerOpenChange={setWorkspaceViewerOpen}
                onLoadedIds={onWorkspaceIds}
              />
            ) : (
            <>
            {showMatchBanner && (
              <MatchBanner t={t} count={mediaIds?.length ?? 0} onDismiss={() => setMatchBannerDismissed(true)} className="mb-5" />
            )}
            {scanNotice && !showLoading && (items.length > 0 || foundCount > 0) && <div className="mb-5">{scanNotice}</div>}
            {showLoading ? (
              <GallerySkeleton t={t} />
            ) : (loadError && items.length === 0) || groupFailed || faceFailed ? (
              <ErrorState t={t} onRetry={() => setReloadKey((k) => k + 1)} />
            ) : items.length === 0 ? (
              faceActive ? (
                <FaceFilterEmptyState t={t} onClear={onFaceClear} />
              ) : !likedView && effTab === "mine" ? (
                // A Guest with no selfie has nothing to have failed at — they
                // have not searched yet. Invite the scan instead of reporting
                // a match that was never attempted.
                faceSearchOn && !hasSelfie ? (
                  <ScanPromptState t={t} onRescan={onRescan} onBrowseAll={() => gotoGallery("all")} />
                ) : (
                  <NoMatchState t={t} stillFinding={stillFinding} onRescan={onRescan} onBrowseAll={() => gotoGallery("all")} contactUrl={contactUrl} onContactClick={onContactClick} />
                )
              ) : (
                <EmptyState
                  t={t}
                  likedView={likedView}
                  unlocked={unlocked}
                  // Reaching here with the group tab selected means Liked is
                  // filtering it, and Liked's own copy is what shows — the tab
                  // is not what this state is about.
                  tab={effTab === "group" ? "all" : effTab}
                  onOpenPrivate={() => setPasscodeOpen(true)}
                  onRescan={faceSearchOn && !hasSelfie ? onRescan : undefined}
                />
              )
            ) : (
              <GridRefresh t={t} refreshing={refreshing}>
                {/* ONE continuous masonry grid over the full flat list — every
                    loaded photo appears exactly once, in API order (folder
                    pills filter server-side, so no client-side partitioning).
                    My People is the one view that sections it, by how many of
                    the Guest's friends are in each photo. */}
                {groupView ? (
                  <BucketedGrid
                    t={t}
                    items={displayed}
                    buckets={itemBuckets}
                    labels={groupFeed?.labels ?? []}
                    stickyTop={controlRowH}
                    selectMode={selectMode}
                    isSelected={isSelected}
                    liked={liked}
                    onOpen={(i) => setViewerIndex(i)}
                    onToggleSelect={toggleSel}
                    onToggleLike={toggleLike}
                    onEnterSelectWith={canSelect ? enterSelectWith : undefined}
                    onDownload={canDownload ? requestDownloadOne : undefined}
                    onShare={shareOne}
                    onCollect={curator ? openSaveFor : undefined}
                    scrollRef={desktopScrollRef}
                    reveal={reveal}
                    revealInset={{ top: controlRowH, bottom: 0 }}
                    footer
                  />
                ) : (
                <GalleryGrid
                  t={t}
                  items={displayed}
                  selectMode={selectMode}
                  isSelected={isSelected}
                  liked={liked}
                  onOpen={(i) => setViewerIndex(i)}
                  onToggleSelect={toggleSel}
                  onToggleLike={toggleLike}
                  onEnterSelectWith={canSelect ? enterSelectWith : undefined}
                  onDownload={canDownload ? requestDownloadOne : undefined}
                  onShare={shareOne}
                  onCollect={curator ? openSaveFor : undefined}
                  scrollRef={desktopScrollRef}
                  reveal={reveal}
                  revealInset={{ top: controlRowH, bottom: 0 }}
                  footer
                />
                )}
                {loadingMore && (
                  <div className="flex justify-center py-6">
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" style={{ color: t.brand }} />
                  </div>
                )}
              </GridRefresh>
            )}

            {galleryDone && scanNotice && items.length > END_NOTICE_MIN_PHOTOS && <div className="mt-10">{scanNotice}</div>}
            {galleryDone && !scanNotice && (
              <OutroBand
                t={t}
                event={event}
                reviewUrl={reviewUrl}
                onReviewClick={onReviewClick}
                contactUrl={contactUrl}
                onContactClick={onContactClick}
              />
            )}
            </>
            )}
          </div>

          <PolicyFooter t={t} className="pb-10" />
        </div>
      </div>
      )}

      {/* ── MOBILE: bottom nav + separate Home / Gallery tabs ────────────── */}
      {!isDesktop && (
      <div className="flex min-h-0 flex-1 flex-col">
        <Collapse open={!chromeFolded}>
        <MobileTopBar
          t={t}
          event={event}
          hasStudio={hasStudio}
          showEventName={view !== "home"}
          reviewUrl={reviewUrl}
          contactUrl={contactUrl}
          onReviewClick={onReviewClick}
          onContactClick={onContactClick}
          onShare={onShare}
          onOpenProfile={() => setProfileOpen(true)}
          onResetToTop={resetMobileToTop}
          guestName={session.name}
          photoUrl={photoUrl}
        />
        </Collapse>
        {view === "home" ? (
          <div
            ref={mobileScrollRef}
            className="flex-1 overflow-y-auto"
            style={{ scrollbarWidth: "none", overscrollBehavior: "contain" }}
          >
            <CoverMasthead
              t={t}
              event={event}
              branding={branding}
              band={welcomeBand}
              onBandAction={onBandAction}
              date={date}
            />
            <div
              className="mx-auto w-full max-w-[460px] px-5 pt-6"
              style={{ paddingBottom: "calc(120px + env(safe-area-inset-bottom))" }}
            >
              <PolicyFooter t={t} />
            </div>
          </div>
        ) : selectionShown ? (
          <SelectionWorkspace
            key={workspaceEntry.seq}
            entry={workspaceEntry}
            t={t}
            desktop={false}
            uid={uniqueIdentifier}
            bookingId={bookingId}
            studio={studio}
            eventName={event.event_name ?? ""}
            col={col}
            folders={folders}
            liked={liked}
            toggleLike={toggleLike}
            applyLikes={applyLikes}
            seedLikes={seedLikes}
            canDownload={canDownload}
            onDownloadOne={requestDownloadOne}
            onShare={shareOne}
            onBulkDownload={(name, resolve) => withVisitGate(() => startDownload(name, resolve))}
            toPlanSource={toPlanSource}
            notify={notify}
            onReauth={reauth}
            stickyTop={0}
            contactUrl={contactUrl}
            onReview={() => setReviewOpen(true)}
            onViewerOpenChange={setWorkspaceViewerOpen}
            onLoadedIds={onWorkspaceIds}
          />
        ) : (
          <MobileGalleryView
            t={t}
            unlocked={unlocked}
            tab={tab}
            setTab={(k) => {
              setTab(k);
              setFolder(ALL);
              setLikedView(false);
              resetGroupPaging();
              exitSelect();
            }}
            onOpenPrivate={() => setPasscodeOpen(true)}
            folders={folders}
            folderCounts={folderCounts}
            folder={folder}
            setFolder={(f) => {
              // See desktopSelectFolder: a pill under a face filter goes back
              // to browsing by folder.
              if (faceActive) faceClear();
              setFolder(f);
              exitSelect();
            }}
            items={displayed}
            loading={showLoading}
            refreshing={refreshing}
            loadError={loadError}
            onRetry={() => setReloadKey((k) => k + 1)}
            loadingMore={loadingMore}
            // See onDesktopScroll: no next page while the set is being replaced.
            hasMore={hasMore && !refreshing}
            onLoadMore={loadMore}
            totalForViewAll={allCount ?? undefined}
            scrollRef={mobileScrollRef}
            likedView={likedView}
            onSelectLiked={() => {
              setLikedView(true);
              exitSelect();
              mobileScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
            }}
            selectMode={selectMode}
            collapsed={chromeFolded}
            onScrollPosition={fold.onScroll}
            isSelected={isSelected}
            selectionHint={selectionHint}
            scopeTotal={totalForView}
            selectAll={selectAll}
            onSelectAll={selectAllInView}
            onClearSelectAll={clearSelectAll}
            liked={liked}
            onToggleSelect={toggleSel}
            onToggleLike={toggleLike}
            onEnterSelectWith={canSelect ? enterSelectWith : undefined}
            onDownload={canDownload ? requestDownloadOne : undefined}
            onShare={shareOne}
            onCollect={curator ? openSaveFor : undefined}
            reveal={reveal}
            onOpen={(i) => setViewerIndex(i)}
            onToggleSelectMode={() => (selectMode ? exitSelect() : setSelectMode(true))}
            canSelect={canSelect}
            canDownloadAll={canDownloadAll}
            zipping={zipping}
            onDownloadAll={downloadGalleryZip}
            downloadCount={totalForView}
            galleryDone={galleryDone}
            event={event}
            reviewUrl={reviewUrl}
            onReviewClick={onReviewClick}
            contactUrl={contactUrl}
            onContactClick={onContactClick}
            onRescan={onRescan}
            onBrowseAll={() => gotoGallery("all")}
            faceSearchOn={faceSearchOn}
            hasSelfie={hasSelfie}
            showMatchBanner={showMatchBanner}
            matchCount={mediaIds?.length ?? 0}
            onDismissMatchBanner={() => setMatchBannerDismissed(true)}
            scanNotice={scanNotice}
            stillFinding={stillFinding}
            foundCount={foundCount}
            showGroup={showPeopleTab}
            itemBuckets={itemBuckets}
            groupLabels={groupFeed?.labels ?? []}
            groupFailed={groupFailed || faceFailed}
            faceBar={faceBar}
            filtering={faceActive}
            onClearFaces={onFaceClear}
            // Only while the tab is offered: the studio switching the feature
            // off mid-visit must take the menu badge with it.
            pendingCount={showPeopleTab ? (friendFinder?.pending_count ?? 0) : 0}
          />
        )}

        <BottomNav t={t} active={navActive} hidden={navHidden} onHome={goHome} onGallery={goGallery} onLiked={goLiked} />
      </div>
      )}

      {/* The select action bar. With the collections switch on, every guest
          gets the same one: Like, Download where allowed, and Add to
          collection for a curator. With it off, a plain guest's bar is Cancel +
          Download only: Download is then the ONLY action, which is why select
          mode is unreachable for them when the studio has downloads off (see
          `canSelect`); the guard below is belt-and-braces for that. */}
      {selectMode && (curator || bulkLikeOn) && !selectionShown && (
        <CuratorSelectionBar
          t={t}
          label={selectionLabel}
          count={selectedCount}
          likeMode={bulkLikeMode(displayed.filter((i) => isSelected(i._id)).map((i) => i._id), liked, selectionKnown)}
          onCancel={exitSelect}
          onLike={() => {
            const target = selectionTarget();
            exitSelect();
            void curatorActions.bulkLike(target, { known: selectionKnown });
          }}
          onCollect={curator ? () => openSave(selectionTarget(), exitSelect) : undefined}
          onDownload={canDownload ? downloadSelected : undefined}
          busy={zipping}
          // Select mode hides the bottom nav, so the bar takes its place.
          aboveNav={false}
        />
      )}
      {selectMode && !curator && !bulkLikeOn && (
        <div
          // On a phone, where the bottom nav was: select mode hides the nav.
          // Clears the home-indicator inset so a notched phone does not cover
          // it. The laptop keeps the offset it always had.
          className="fixed inset-x-0 z-40 flex justify-center px-5 lg:bottom-6"
          style={{ bottom: isDesktop ? "calc(84px + env(safe-area-inset-bottom))" : "calc(16px + env(safe-area-inset-bottom))" }}
        >
          <div className="flex w-full max-w-[460px] items-center justify-between gap-3 rounded-full px-4 py-2" style={{ background: t.card, boxShadow: t.shadow }}>
            <span className="truncate text-[12.5px] font-extrabold" style={{ color: t.text }}>
              {selectionLabel}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={exitSelect} className="cursor-pointer rounded-full px-2.5 py-2 text-[12.5px] font-bold" style={{ color: t.muted }}>
                Cancel
              </button>
              {canDownload && (
                <button
                  type="button"
                  onClick={downloadSelected}
                  disabled={selectedCount === 0 || zipping}
                  className="cursor-pointer whitespace-nowrap rounded-full px-4 py-2 text-[12.5px] font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
                  style={{ background: t.brand, color: t.onBrand }}
                >
                  {zipping ? (
                    "Preparing…"
                  ) : (
                    <>
                      Download
                      <span className="hidden sm:inline"> ({selectedCount.toLocaleString("en-IN")})</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* viewer: the reel on phones and tablets, the framed viewer on desktop */}
      {viewerIndex != null && displayed[viewerIndex] && !isDesktop && (
        <ReelViewer
          items={displayed}
          index={viewerIndex}
          onNav={setViewerIndex}
          onClose={closeViewer}
          liked={liked}
          onToggleLike={toggleLike}
          selectMode={selectMode}
          isSelected={isSelected}
          onToggleSelect={toggleSel}
          canDownload={canDownload}
          onDownload={requestDownloadOne}
          onShare={shareOne}
          // See onDesktopScroll: no next page while the set is being replaced.
          hasMore={hasMore && !refreshing}
          loadingMore={loadingMore}
          onLoadMore={loadMore}
          onCollect={curator ? openSaveFor : undefined}
          attribution={curator ? attributionFor : undefined}
        />
      )}
      {viewerIndex != null && displayed[viewerIndex] && isDesktop && (
        <PhotoViewer
          items={displayed}
          index={viewerIndex}
          onClose={closeViewer}
          onNav={setViewerIndex}
          liked={liked}
          onToggleLike={toggleLike}
          selectMode={selectMode}
          isSelected={isSelected}
          onToggleSelect={toggleSel}
          onToast={setToast}
          canDownload={canDownload}
          onDownload={requestDownloadOne}
          onCollect={curator ? openSaveFor : undefined}
          attribution={curator ? attributionFor : undefined}
          // As for the reel: Next past the last loaded photo loads the next
          // page rather than wrapping; never while the set is being replaced.
          hasMore={hasMore && !refreshing}
          onLoadMore={loadMore}
        />
      )}

      {/* "tell us about you" — non-dismissible, held over everything else */}
      {showIntakeSheet && (
        <IntakeSheet
          showName={needsName}
          teams={needsTeam ? intakeTeams : []}
          onSubmit={submitIntake}
        />
      )}

      {/* The Studio's required visit, at the first download — dismissible,
          and stacked over the PhotoViewer so a download started there is
          answered without leaving the photo. */}
      {visitGateOpen && gate && (
        <VisitGateSheet
          gate={gate}
          visited={visitedPlatform !== null}
          busy={visitSaving}
          onVisit={() => onVisit(gate.platform)}
          onContinue={() => void continueVisitGate()}
          onClose={dismissVisitGate}
        />
      )}

      {/* passcode — the optional "Unlock" action, or (face search off, nothing
          public) the non-dismissible sheet that is this Guest's only way in.
          Never over the intake sheet: the name/team question always comes
          first. The in-gallery access re-check above closes this on its own if
          the Studio grants access while the Guest sits here, because that
          patches `guest_type` and `passcodeRequired` goes false with it. */}
      {passcodeSheetOpen && (
        <PasscodeSheet
          required={passcodeRequired}
          studioName={hasStudio ? event.company_name : undefined}
          contactUrl={contactUrl}
          onContactClick={onContactClick}
          onSignOut={onSignOut}
          onClose={() => setPasscodeOpen(false)}
          onSuccess={() => {
            onSessionChange({ guest_type: "host" });
            setPasscodeOpen(false);
            // The media loader keys on the VIEW (tab/folder/liked), not on auth,
            // so promoting the guest to host doesn't refetch on its own — a guest
            // sitting on All Photos would keep staring at the Highlights subset
            // until they touched a tab. Bump reloadKey instead of adding
            // session.guest_type to the effect's deps, so that dependency list
            // stays about the view. Whichever tab they were on is the tab they
            // stay on; it just widens under them.
            exitSelect();
            setReloadKey((k) => k + 1);
            setToast("Full gallery unlocked");
          }}
        />
      )}

      {/* profile / DP */}
      {profileOpen && (
        <ProfileSheet
          name={session.name}
          photoUrl={photoUrl}
          profileFace={profileFace}
          faceSearchOn={faceSearchOn}
          hasSelfie={hasSelfie}
          onClose={() => setProfileOpen(false)}
          onRescan={() => {
            setProfileOpen(false);
            onRescan();
          }}
          onSignOut={onSignOut}
          onRemoveFaceData={async () => {
            await removeGuestFaceData(uniqueIdentifier);
            // Back to the unmatched lounge: no cached match set, no selfie.
            clearCachedMediaIds(uniqueIdentifier);
            onSessionChange({ selfie_id: null, selfie_url: null, has_selfie: false, profile_face_url: null });
            setProfileOpen(false);
            setToast("Your face data was removed.");
          }}
          onOpenGuestControl={
            caps.canSend
              ? () => {
                  setProfileOpen(false);
                  setGuestControlOpen(true);
                }
              : undefined
          }
          tour={
            caps.canSend
              ? {
                  label: TOUR_CHROME[lang].replay,
                  hint: TOUR_CHROME[lang].replayHint,
                  onReplay: () => {
                    setProfileOpen(false);
                    setTourReplay((n) => n + 1);
                  },
                }
              : undefined
          }
        />
      )}

      {/* Collections: the Save sheet, Review and send, Guest Control. */}
      {curator && curatorActions.saveSheet}
      {curator && reviewOpen && (
        <ReviewSendSheet
          t={t}
          desktop={isDesktop}
          studio={studio}
          uid={uniqueIdentifier}
          bookingId={bookingId}
          col={col}
          onClose={() => setReviewOpen(false)}
          onReauth={reauth}
        />
      )}
      {caps.canSend && guestControlOpen && (
        <GuestControlSheet
          t={t}
          desktop={isDesktop}
          studio={studio}
          uid={uniqueIdentifier}
          bookingId={bookingId}
          eventName={event.event_name ?? ""}
          faceSearchOn={faceSearchOn}
          messageTemplates={event.company_guest_message_templates}
          coverUrl={event.background_image}
          coverPosition={event.background_position}
          notify={notify}
          onClose={() => setGuestControlOpen(false)}
          onReauth={reauth}
        />
      )}

      {/* The Client's guided tour (lib/client-tour.ts): over everything,
          started only while nothing else is up. */}
      <ClientTour
        t={t}
        uid={uniqueIdentifier}
        lang={lang}
        studio={studio}
        eligible={caps.canSend}
        idle={!overlayOpen && !selectMode}
        replaySeq={tourReplay}
        onRunningChange={setTourRunning}
        onAction={(action) => {
          // Both bring back the folded top bar and nav: the step points there.
          setTourUnfold((n) => n + 1);
          if (action === "reveal-nav") return;
          setProfileOpen(false);
          setGuestControlOpen(false);
          setReviewOpen(false);
        }}
      />

      {/* The bulk-download pre-flight, and then the progress surface for the
          same run — one component, deliberately not closed when the download
          starts. A multi-hour download deserves better than a toast, and a
          batched download structurally needs somewhere to click each part. */}
      <DownloadPlanModal
        flow={downloadFlow}
        theme={t}
        audience="guest"
        shareUrl={typeof window !== "undefined" ? window.location.href : undefined}
        onSelectFewer={selectAllInView}
      />

      {/* Quality choice for a SINGLE photo. Opens only when this guest is
          entitled to the unwatermarked copy and the photo actually has one —
          otherwise the tile, chip and one-item selection all save straight away
          as they always did. */}
      <QualityChoiceSheet {...singleDownload.sheet} audience="guest" theme={t} />
      {/* iPhone only: the second tap the share sheet sometimes needs, and the
          press-and-hold view for a browser with no share sheet. */}
      <SavePhotoSheet {...singleDownload.saveSheet} theme={t} />

      {/* toast */}
      {/* Over an open viewer the toast rises above it (the viewer is z-70) and
          turns light, or a download or share started from the photo would
          report into the near-black behind it, unseen. On a phone it moves to
          the top, clear of the reel's side buttons. */}
      {toast && (
        <div
          className={`pointer-events-none fixed inset-x-0 flex justify-center px-5 ${
            anyViewerOpen ? "z-[80] lg:bottom-8 lg:top-auto" : `bottom-[150px] lg:bottom-8 ${collectionsSheetOpen ? "z-[80]" : "z-50"}`
          }`}
          style={anyViewerOpen && !isDesktop ? { top: "calc(60px + env(safe-area-inset-top))" } : undefined}
        >
          <div
            className={`flex max-w-full items-center gap-3 rounded-full px-4 py-2.5 text-[12.5px] font-bold shadow-lg ${typeof toast === "string" ? "" : "pointer-events-auto"}`}
            style={anyViewerOpen ? { background: "rgba(255,253,245,0.95)", color: SIGNAL.viewer } : { background: SIGNAL.viewer, color: "#fff" }}
          >
            {/* With buttons, a long collection name gives way to them; a plain
                message wraps as it always did. */}
            {typeof toast === "string" ? toast : <span className="min-w-0 truncate">{toast.text}</span>}
            {typeof toast !== "string" && (toast.undo || toast.action) && (
              <span className="-my-1 -mr-1.5 flex shrink-0 items-center gap-1">
                {toast.undo && (
                  <button
                    type="button"
                    onClick={() => {
                      const undo = toast.undo;
                      setToast(null);
                      undo?.();
                    }}
                    className="cursor-pointer rounded-full px-2.5 py-1 text-[12.5px] font-extrabold"
                    style={{ color: "inherit", background: anyViewerOpen ? "rgba(20,16,8,0.08)" : "rgba(255,255,255,0.14)" }}
                  >
                    Undo
                  </button>
                )}
                {toast.action && (
                  <button
                    type="button"
                    onClick={() => {
                      const run = toast.action?.run;
                      setToast(null);
                      run?.();
                    }}
                    className="cursor-pointer rounded-full px-3 py-1 text-[12.5px] font-extrabold"
                    style={{ background: t.brand, color: t.onBrand }}
                  >
                    {toast.action.label}
                  </button>
                )}
              </span>
            )}
          </div>
        </div>
      )}

      {/* triggered review nudge — mobile bottom sheet, desktop corner card */}
      {nudge && reviewUrl && !tourRunning && (
        <ReviewNudge
          t={t}
          variant={isDesktop ? "corner" : "sheet"}
          reason={nudge}
          reviewUrl={reviewUrl}
          onReviewClick={onReviewClick}
          onDismiss={() => setNudge(null)}
        />
      )}
    </div>
  );
}

type Theme = ReturnType<typeof useEventTheme>["theme"];

/** Tracks the `lg` (1024px) breakpoint so exactly one shell mounts at a time.
 *  Reads synchronously on first render (this tree is client-only, mounted
 *  behind a loading gate) so there's no wrong-shell flash. Exported for the
 *  welcome screen, whose event title switches to the desktop size at the same
 *  breakpoint the lounge's shells do. */
const LG_QUERY = "(min-width: 1024px)";
export function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(LG_QUERY).matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(LG_QUERY);
    const onChange = () => setIsDesktop(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isDesktop;
}

function PolicyFooter({ t, className = "" }: { t: Theme; className?: string }) {
  const { openPolicy } = usePolicy();
  const linkCls = "cursor-pointer underline-offset-2 hover:underline";
  return (
    <div className={`flex flex-col items-center gap-1.5 text-[11.5px] font-medium ${className}`} style={{ color: t.faint }}>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
        <button type="button" onClick={() => openPolicy("terms")} className={linkCls}>
          Terms
        </button>
        <span aria-hidden>·</span>
        <button type="button" onClick={() => openPolicy("privacy")} className={linkCls}>
          Privacy
        </button>
        <span aria-hidden>·</span>
        <button type="button" onClick={() => openPolicy("cookies")} className={linkCls}>
          Cookies
        </button>
      </div>
      {/* noreferrer keeps the gallery's private address out of the other site's logs. */}
      <a href={poweredByUrl()} target="_blank" rel="noopener noreferrer" className={linkCls}>
        Powered by Vyavasth
      </a>
    </div>
  );
}

/* ── mobile gallery tab ─────────────────────────────────────────────────── */

function MobileGalleryView(props: {
  t: Theme;
  unlocked: boolean;
  tab: GalleryTab;
  setTab: (k: GalleryTab) => void;
  /** True once this Guest has a friends group — adds the third segment, the
   *  header slot and the bucketed feed. */
  showGroup: boolean;
  /** Bucket index per item and divider text per bucket, for My People. */
  itemBuckets: number[];
  groupLabels: string[];
  /** The friends directory failed to load, so My People has no feed and never
   *  will without a retry — distinct from a group that is simply empty. Also
   *  true when a face filter selection could not be fetched. */
  groupFailed: boolean;
  /** The face filter bar for this tab, or null. Rendered under the tabs. */
  faceBar: React.ReactNode;
  /** A face filter chip is selected: an empty grid says so rather than
   *  reporting no matches. */
  filtering: boolean;
  /** The face filter is moving the grid to a new set: the photos on screen
   *  stay, dimmed, until it is in (see the parent's `refreshing`). */
  refreshing: boolean;
  onClearFaces: () => void;
  /** People waiting on this guest. On a phone the badge sits on the overflow
   *  menu button (and on "Manage my people" inside it), not on the tab. */
  pendingCount: number;
  onOpenPrivate: () => void;
  folders: CustomFolder[];
  folderCounts: Record<string, number>;
  folder: string;
  setFolder: (f: string) => void;
  items: GuestMediaItem[];
  loading: boolean;
  loadError: boolean;
  onRetry: () => void;
  loadingMore: boolean;
  hasMore: boolean;
  onLoadMore: () => void;
  likedView: boolean;
  onSelectLiked: () => void;
  selectMode: boolean;
  /** The guest has scrolled down: the folder pills fold away, leaving the
   *  switcher and the menu on one line (see gallery/collapseOnScroll.ts). */
  collapsed: boolean;
  /** Every scroll of the grid, for the fold. */
  onScrollPosition: (el: HTMLElement) => void;
  isSelected: (id: string) => boolean;
  /** Quiet line under Select all; only set for large selections. */
  selectionHint?: string;
  /** Photos in the active view — shown on the Select all button. */
  scopeTotal: number;
  selectAll: boolean;
  onSelectAll: () => void;
  onClearSelectAll: () => void;
  liked: Set<string>;
  onToggleSelect: (i: GuestMediaItem) => void;
  onToggleLike: (i: GuestMediaItem) => void;
  /** Absent when the studio has turned downloads off — select mode's only
   *  action is Download, so there is nothing to enter select mode for. */
  onEnterSelectWith?: (i: GuestMediaItem) => void;
  /** Absent when the studio has turned downloads off — the tile menu then
   *  offers no Download at all rather than a disabled one. */
  onDownload?: (i: GuestMediaItem) => void;
  /** The tile menu's Share (touch devices only, see gallery/tileMenuActions.ts). */
  onShare?: (i: GuestMediaItem) => void;
  /** "Add to collection", for curators only. */
  onCollect?: (i: GuestMediaItem) => void;
  /** The photo to bring into view as the viewer closes (see closeViewer). */
  reveal: { id: string; seq: number } | null;
  onOpen: (index: number) => void;
  onToggleSelectMode: () => void;
  /** False hides the Select entry point (its only action is Download). */
  canSelect: boolean;
  canDownloadAll: boolean;
  zipping: boolean;
  onDownloadAll: () => void;
  /** Photos the header Download would fetch, shown on its label. */
  downloadCount?: number;
  galleryDone: boolean;
  event: ReturnType<typeof useEventTheme>["event"];
  reviewUrl: string | null;
  onReviewClick: () => void;
  contactUrl: string | null;
  onContactClick: () => void;
  onRescan: () => void;
  onBrowseAll: () => void;
  /** The event's face search switch — hides the My Photos segment and swaps
   *  the empty states, exactly as on desktop. */
  faceSearchOn: boolean;
  /** This Guest has a validated selfie. */
  hasSelfie: boolean;
  showMatchBanner: boolean;
  matchCount: number;
  onDismissMatchBanner: () => void;
  /** Photos are still being scanned, or more were found: what to say, or null. */
  scanNotice: React.ReactNode;
  stillFinding: boolean;
  foundCount: number;
  /** Count shown on the "All" pill. */
  totalForViewAll?: number;
  /** The grid's scroll container: infinite scroll hangs off it, and the
   *  masonry windows against it. */
  scrollRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const { t, unlocked, tab, setTab, onOpenPrivate, folders, folderCounts, folder, setFolder, items, loading, loadingMore, hasMore, onLoadMore, likedView, onSelectLiked, selectMode, collapsed, onScrollPosition, isSelected, selectionHint, scopeTotal, selectAll, onSelectAll, onClearSelectAll, liked, canSelect, canDownloadAll, zipping, galleryDone, event, reviewUrl, onReviewClick, contactUrl, onContactClick, onRescan, onBrowseAll, faceSearchOn, hasSelfie, showMatchBanner, matchCount, onDismissMatchBanner, scanNotice, stillFinding, foundCount, totalForViewAll, scrollRef, showGroup, itemBuckets, groupLabels, groupFailed, faceBar, filtering, refreshing, onClearFaces } = props;

  // Mirrors the parent's `effTab`: with face search off there is no My Photos,
  // whatever `tab` still holds.
  const effTab: GalleryTab = !faceSearchOn ? "all" : tab === "group" && !showGroup ? "mine" : tab;
  /** Mirrors the parent's: Liked is a filter over whatever tab is selected, so
   *  it is NOT the group view even while My People is the selected tab. */
  const groupView = effTab === "group" && !likedView;

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    onScrollPosition(el);
    if (hasMore && !loadingMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 400) onLoadMore();
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* Control row, two lines: switcher + Download-all/Select on the first,
          folder pills (with counts) on the second. The old "All Photos"
          heading and standalone "N photos" line are gone — counts now live
          only next to the folder names they describe. In Liked (a bottom-nav
          tab on mobile, not a pill) the filters don't apply, so only the
          select/download cluster shows. */}
      {/* `relative z-30`: the overflow menu hangs out of this row, and the
          scroll container below is a LATER sibling — so without a stacking
          level here the photos paint over the menu, whatever z-index the menu
          itself carries. The tiles' entrance animation is a transform, which
          gives each one its own stacking context and made it certain. */}
      {/* `pb-3` here and `pt-3` on the grid below: scrolled photos are cut off
          at the header's bottom edge, so the space between them has to belong
          to the header, or a scrolled photo would sit flush against the face
          bar (or the pills, or the folded line). */}
      <div className="fx-rise relative z-30 px-4 pb-3 pt-3" style={{ background: t.bg }}>
        <div className="flex items-center justify-between gap-2">
          {selectMode ? (
            // The count and Cancel are in the action bar at the bottom.
            <SelectAllToggle
              t={t}
              selectAll={selectAll}
              scopeTotal={scopeTotal}
              onSelectAll={onSelectAll}
              onClearSelectAll={onClearSelectAll}
              hint={selectionHint}
            />
          ) : likedView ? (
            <span className="text-[13px] font-bold" style={{ color: t.text }}>
              Liked
            </span>
          ) : (
            // No request badge on the tab on a phone: it lives on the menu
            // button beside it, which is where "Manage my people" is.
            <UnlockAwareSwitcher t={t} tab={tab} setTab={setTab} showMine={faceSearchOn} showGroup={showGroup} />
          )}
          <ActionsCluster
            t={t}
            likedView={likedView}
            onSelectLiked={onSelectLiked}
            selectMode={selectMode}
            canSelect={canSelect}
            onToggleSelectMode={props.onToggleSelectMode}
            canDownloadAll={canDownloadAll}
            zipping={zipping}
            onDownloadAll={props.onDownloadAll}
            downloadCount={props.downloadCount}
            unlocked={unlocked}
            onOpenPrivate={onOpenPrivate}
            overflow
            menuBadgeCount={showGroup ? props.pendingCount : 0}
          />
        </div>

        {/* Folder pills do not apply to My People, whose feed is about who is
            in each photo, not which folder. Under a face filter they stay, with
            All lit (the filter covers the whole tab): hiding them made the bar
            jump up under the guest's finger on the first tap. They fold away
            while the guest scrolls down, and in select mode, where switching
            folder would end the selection anyway. */}
        {!groupView && !likedView && (
          <Collapse open={!collapsed && !selectMode}>
            <FolderPillsRow
              t={t}
              folders={folders}
              folderCounts={folderCounts}
              folder={folder}
              setFolder={setFolder}
              allCount={totalForViewAll}
              className="mt-2.5 pb-1"
            />
          </Collapse>
        )}

        {/* The face filter bar is header, not content: it stays put while the
            photos scroll under it, folds away with the pills on a scroll down
            and comes back on the first scroll up. Not while selecting: a new
            face filter would replace the set being selected from. */}
        {faceBar && (
          <Collapse open={!collapsed && !selectMode}>
            <div className="pt-2.5">{faceBar}</div>
          </Collapse>
        )}
      </div>

      {/* grid */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto pt-3"
        onScroll={onScroll}
        style={{
          scrollbarWidth: "none",
          overscrollBehavior: "contain",
          // Clears the bottom nav AND the home indicator, so the last row of
          // photos can always be scrolled out from under both.
          paddingBottom: "calc(130px + env(safe-area-inset-bottom))",
        }}
      >
        <div className="mx-auto w-full max-w-[760px] px-4">
          {showMatchBanner && <MatchBanner t={t} count={matchCount} onDismiss={onDismissMatchBanner} className="mb-5" />}
          {scanNotice && !loading && (items.length > 0 || foundCount > 0) && <div className="mb-5">{scanNotice}</div>}
          {loading ? (
            <GallerySkeleton t={t} />
          ) : (props.loadError && items.length === 0) || groupFailed ? (
            <ErrorState t={t} onRetry={props.onRetry} />
          ) : items.length === 0 ? (
            filtering ? (
              <FaceFilterEmptyState t={t} onClear={onClearFaces} />
            ) : !likedView && effTab === "mine" ? (
              faceSearchOn && !hasSelfie ? (
                <ScanPromptState t={t} onRescan={onRescan} onBrowseAll={onBrowseAll} />
              ) : (
                <NoMatchState t={t} stillFinding={stillFinding} onRescan={onRescan} onBrowseAll={onBrowseAll} contactUrl={contactUrl} onContactClick={onContactClick} />
              )
            ) : (
              <EmptyState
                t={t}
                likedView={likedView}
                unlocked={unlocked}
                // See the desktop shell: the group tab reaches this only under
                // the Liked filter, whose copy ignores the tab.
                tab={effTab === "group" ? "all" : effTab}
                onOpenPrivate={onOpenPrivate}
                onRescan={faceSearchOn && !hasSelfie ? onRescan : undefined}
              />
            )
          ) : (
            <GridRefresh t={t} refreshing={refreshing}>
              {groupView ? (
                <BucketedGrid
                  t={t}
                  items={items}
                  buckets={itemBuckets}
                  labels={groupLabels}
                  // The mobile control row sits outside the scroll container,
                  // so a divider pins at the top of the scroller itself.
                  stickyTop={0}
                  selectMode={selectMode}
                  isSelected={isSelected}
                  liked={liked}
                  onOpen={props.onOpen}
                  onToggleSelect={props.onToggleSelect}
                  onToggleLike={props.onToggleLike}
                  onEnterSelectWith={props.onEnterSelectWith}
                  onDownload={props.onDownload}
                  onShare={props.onShare}
                  onCollect={props.onCollect}
                  scrollRef={scrollRef}
                  reveal={props.reveal}
                  revealInset={{ top: 0, bottom: MOBILE_NAV_CLEARANCE }}
                  footer
                />
              ) : (
              <GalleryGrid
                t={t}
                items={items}
                selectMode={selectMode}
                isSelected={isSelected}
                liked={liked}
                onOpen={props.onOpen}
                onToggleSelect={props.onToggleSelect}
                onToggleLike={props.onToggleLike}
                onEnterSelectWith={props.onEnterSelectWith}
                onDownload={props.onDownload}
                onShare={props.onShare}
                onCollect={props.onCollect}
                scrollRef={scrollRef}
                reveal={props.reveal}
                revealInset={{ top: 0, bottom: MOBILE_NAV_CLEARANCE }}
                footer
              />
              )}
              {loadingMore && (
                <div className="flex justify-center py-6">
                  <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" style={{ color: t.brand }} />
                </div>
              )}
            </GridRefresh>
          )}

          {galleryDone && scanNotice && items.length > END_NOTICE_MIN_PHOTOS && <div className="mt-10">{scanNotice}</div>}
          {galleryDone && !scanNotice && (
            <OutroBand
              t={t}
              event={event}
              reviewUrl={reviewUrl}
              onReviewClick={onReviewClick}
              contactUrl={contactUrl}
              onContactClick={onContactClick}
            />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * My People's grid: the same `GalleryGrid`, once per bucket, with a divider
 * between the runs.
 *
 * The feed is ONE ranked list now (most liked, then most of the Guest's people
 * — see lib/friend-finder/feed.ts), so it always arrives as a single bucket
 * with no label and this renders one run and no divider. The run machinery is
 * kept rather than torn out so the grid needs no second code path should the
 * feed ever be sectioned again.
 *
 * One flat `items` array still backs the whole thing — the lightbox, the
 * selection and the downloads all read it unchanged — and each run simply
 * renders a window into it. `onOpen` is the only thing that needs care: the
 * grid reports an index within the slice it was given, so the run's own start
 * is added back before it reaches the viewer.
 *
 * Not a change to GalleryGrid. It stays a component that renders whatever list
 * it is handed, which is exactly why this could be built on top of it.
 */
function BucketedGrid({
  t,
  items,
  buckets,
  labels,
  stickyTop,
  onOpen,
  ...grid
}: {
  t: Theme;
  items: GuestMediaItem[];
  /** Bucket index per item, parallel to `items`. */
  buckets: number[];
  /** Divider text per bucket index. An empty string means no divider — which
   *  is what a one-member group gets, since there is only ever one bucket. */
  labels: string[];
  /** Where a divider pins: under the desktop control row, or the top of the
   *  mobile scroll container. */
  stickyTop: number;
  onOpen: (index: number) => void;
  selectMode: boolean;
  isSelected: (id: string) => boolean;
  liked: Set<string>;
  onToggleSelect: (i: GuestMediaItem) => void;
  onToggleLike: (i: GuestMediaItem) => void;
  onEnterSelectWith?: (i: GuestMediaItem) => void;
  onDownload?: (i: GuestMediaItem) => void;
  onShare?: (i: GuestMediaItem) => void;
  onCollect?: (i: GuestMediaItem) => void;
  /** Each run windows itself against this container. */
  scrollRef?: React.RefObject<HTMLDivElement | null>;
  reveal?: { id: string; seq: number } | null;
  revealInset?: { top: number; bottom: number };
  /** The phone's like-and-menu line under each photo (see GalleryGrid). */
  footer?: boolean;
}) {
  // Runs of consecutive items from the same bucket. Pages arrive in bucket
  // order, so in practice there is one run per bucket; building it this way
  // rather than assuming that keeps the render honest if a page ever straddles.
  const runs: { bucket: number; start: number; end: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const bucket = buckets[i] ?? 0;
    const last = runs[runs.length - 1];
    if (last && last.bucket === bucket) last.end = i + 1;
    else runs.push({ bucket, start: i, end: i + 1 });
  }

  return (
    <div className="flex flex-col">
      {runs.map((run) => {
        const label = labels[run.bucket] ?? "";
        return (
          <div key={`${run.bucket}-${run.start}`}>
            {label && (
              <h3
                className="sticky z-20 -mx-1 mb-2 px-1 py-2 text-[12px] font-extrabold uppercase tracking-[0.06em]"
                style={{ top: stickyTop, background: t.bg, color: t.muted }}
              >
                {label}
              </h3>
            )}
            <div className={run.start > 0 ? "mt-1" : ""}>
              <GalleryGrid
                t={t}
                items={items.slice(run.start, run.end)}
                onOpen={(i) => onOpen(run.start + i)}
                {...grid}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Covers the liked-tab and "all"-tab empty cases. `tab === "mine"` with zero
 *  items is handled separately by `NoMatchState`, which has real recovery
 *  actions instead of a passive message.
 *
 *  One case gets real actions here too: a locked guest on All Photos when the
 *  studio has flagged nothing as a Highlight. `restrictToPublicFolders` then
 *  matches nothing, so the guest lands on a dead end whose only exit — the
 *  passcode — was a lock icon in the toolbar they had no reason to connect to
 *  this screen. Mirrors `NoMatchState`'s shape rather than inventing one. */
function EmptyState({
  t,
  likedView,
  unlocked,
  tab,
  onOpenPrivate,
  onRescan,
}: {
  t: Theme;
  likedView: boolean;
  /** Distinguishes a host's empty "All Photos" from a locked guest's empty
   *  Highlights view — the latter needs a nudge toward the passcode, not a
   *  generic "nothing here". */
  unlocked: boolean;
  tab: "mine" | "all";
  /** Opens the passcode sheet — the same one the toolbar's Unlock action uses. */
  onOpenPrivate: () => void;
  /** Present only when face search is on and this Guest has no selfie: then the
   *  passcode is not their only way in, and scanning may well be the easier
   *  one. Absent otherwise, and the button isn't rendered. */
  onRescan?: () => void;
}) {
  const canUnlock = !likedView && tab === "all" && !unlocked;
  if (canUnlock) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 px-8 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.sunken, color: t.faint }}>
          <IconLock size={24} />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[16px] font-extrabold" style={{ color: t.text }}>Nothing shared publicly yet</h2>
          <p className="max-w-[300px] text-[13px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
            The host hasn’t published any photos for everyone yet. If you have the gallery passcode,
            unlock it to see the full gallery.
          </p>
        </div>
        <div className="mt-1 flex w-full max-w-[280px] flex-col gap-2">
          <button
            type="button"
            onClick={onOpenPrivate}
            className="cursor-pointer rounded-full py-3 text-[13px] font-extrabold"
            style={{ background: t.brand, color: t.onBrand }}
          >
            Enter passcode
          </button>
          {onRescan && (
            <button
              type="button"
              onClick={onRescan}
              className="cursor-pointer rounded-full py-3 text-[13px] font-bold"
              style={{ background: t.sunken, color: t.text, border: `1px solid ${t.border}` }}
            >
              Scan my face
            </button>
          )}
        </div>
      </div>
    );
  }
  const msg = likedView
    ? "No liked photos yet — tap the heart on any photo."
    : "No photos here yet.";
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-8 py-20 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.sunken, color: t.faint }}>
        <IconGrid size={24} />
      </span>
      <p className="max-w-[280px] text-[13.5px] font-semibold" style={{ color: t.muted }}>{msg}</p>
    </div>
  );
}

/** Dismissible "Found N photos" banner — replaces the old dedicated ScanFlow
 *  "matched" reveal screen. Only shown once, when the match count resolves
 *  during this visit (see `mediaIdsResolvingThisVisit` at the call site). */
function MatchBanner({ t, count, onDismiss, className = "" }: { t: Theme; count: number; onDismiss: () => void; className?: string }) {
  return (
    <div
      className={`fx-rise flex items-center justify-between gap-3 rounded-2xl px-4 py-3 ${className}`}
      style={{ background: t.accentWash, border: `1px solid ${t.brand}` }}
    >
      <span className="text-[13px] font-bold" style={{ color: t.text }}>
        Found <span style={{ color: t.brand }}>{count}</span> photo{count === 1 ? "" : "s"} of you
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[15px] font-bold"
        style={{ color: t.muted }}
      >
        ×
      </button>
    </div>
  );
}

/**
 * My Photos may not be everything yet. Either photos are still being scanned,
 * or a later search has found more, which the Guest puts on screen themselves.
 */
function ScanNotice({ t, count, shownCount, onShow }: { t: Theme; count: number; shownCount: number; onShow: () => void }) {
  return (
    <div
      role="status"
      className="fx-rise flex items-center justify-between gap-3 rounded-2xl px-4 py-3"
      style={{ background: t.accentWash, border: `1px solid ${t.brand}` }}
    >
      {count > 0 ? (
        <>
          <span className="text-[13px] font-bold" style={{ color: t.text }}>
            We found {foundLabel(count, shownCount)}
          </span>
          <button
            type="button"
            onClick={onShow}
            className="shrink-0 cursor-pointer rounded-full px-4 py-2 text-[12.5px] font-extrabold"
            style={{ background: t.brand, color: t.onBrand }}
          >
            Show
          </button>
        </>
      ) : (
        <div className="flex flex-col gap-0.5">
          <span className="text-[13px] font-bold" style={{ color: t.text }}>
            We&rsquo;re still finding your photos
          </span>
          <span className="text-[12px] font-semibold leading-[1.45]" style={{ color: t.muted }}>
            Some photos are still being scanned. We&rsquo;ll tell you here when we find more of you.
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * My Photos, for a Guest who has not scanned — because they skipped it, or
 * because they have not been asked yet.
 *
 * Deliberately NOT `NoMatchState`: that screen apologises for a search that
 * found nothing, which is a confusing thing to read when you never ran one.
 * This one is an invitation, and it offers the gallery as the other way out, so
 * a Guest who does not want to be face-matched is not cornered.
 */
function ScanPromptState({
  t,
  onRescan,
  onBrowseAll,
}: {
  t: Theme;
  onRescan: () => void;
  onBrowseAll: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-8 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.accentWash, color: t.brand }}>
        <IconScanFace size={24} />
      </span>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[16px] font-extrabold" style={{ color: t.text }}>Find the photos you&rsquo;re in</h2>
        <p className="max-w-[300px] text-[13px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
          Take a quick selfie and we&rsquo;ll gather every photo you appear in.
        </p>
      </div>
      <div className="mt-1 flex w-full max-w-[280px] flex-col gap-2">
        <button
          type="button"
          onClick={onRescan}
          className="cursor-pointer rounded-full py-3 text-[13px] font-extrabold"
          style={{ background: t.brand, color: t.onBrand }}
        >
          Scan my face
        </button>
        <button
          type="button"
          onClick={onBrowseAll}
          className="cursor-pointer rounded-full py-3 text-[13px] font-bold"
          style={{ background: t.sunken, color: t.text, border: `1px solid ${t.border}` }}
        >
          Browse all photos
        </button>
      </div>
    </div>
  );
}

/** The "mine" tab came back empty. While photos are still being scanned
 *  (`stillFinding`) it says so, and offers no rescan: the selfie is not the
 *  problem. After that it covers both "the studio hasn't finished adding photos
 *  yet" and "genuinely not in any photo", which the frontend can't tell apart
 *  (`validateSelfie` already rejects a bad selfie with specific retake guidance
 *  before search ever runs), so it offers all the honest recovery paths rather
 *  than guessing. */
function NoMatchState({
  t,
  stillFinding,
  onRescan,
  onBrowseAll,
  contactUrl,
  onContactClick,
}: {
  t: Theme;
  stillFinding: boolean;
  onRescan: () => void;
  onBrowseAll: () => void;
  contactUrl: string | null;
  onContactClick: () => void;
}) {
  if (stillFinding) {
    return (
      <div role="status" className="flex flex-col items-center justify-center gap-4 px-8 py-16 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.accentWash, color: t.brand }}>
          <IconScanFace size={24} />
        </span>
        <div className="flex flex-col gap-1.5">
          <h2 className="text-[16px] font-extrabold" style={{ color: t.text }}>We&rsquo;re still finding your photos</h2>
          <p className="max-w-[300px] text-[13px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
            Some photos are still being scanned. Keep this page open or come back later, and any photos of you
            will show up here.
          </p>
        </div>
        <button
          type="button"
          onClick={onBrowseAll}
          className="mt-1 w-full max-w-[280px] cursor-pointer rounded-full py-3 text-[13px] font-bold"
          style={{ background: t.sunken, color: t.text, border: `1px solid ${t.border}` }}
        >
          Browse all photos
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center justify-center gap-4 px-8 py-16 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.sunken, color: t.faint }}>
        <IconGrid size={24} />
      </span>
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[16px] font-extrabold" style={{ color: t.text }}>No matches yet</h2>
        <p className="max-w-[300px] text-[13px] font-semibold leading-[1.5]" style={{ color: t.muted }}>
          We couldn’t match any photos to your selfie. This can happen if the studio hasn’t finished adding
          photos, or if none show your face clearly yet.
        </p>
      </div>
      <div className="mt-1 flex w-full max-w-[280px] flex-col gap-2">
        <button
          type="button"
          onClick={onRescan}
          className="cursor-pointer rounded-full py-3 text-[13px] font-extrabold"
          style={{ background: t.brand, color: t.onBrand }}
        >
          Rescan my face
        </button>
        <button
          type="button"
          onClick={onBrowseAll}
          className="cursor-pointer rounded-full py-3 text-[13px] font-bold"
          style={{ background: t.sunken, color: t.text, border: `1px solid ${t.border}` }}
        >
          Browse all photos
        </button>
        {contactUrl && (
          <a
            href={contactUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onContactClick}
            className="cursor-pointer rounded-full py-3 text-center text-[13px] font-bold"
            style={{ color: t.muted }}
          >
            Contact the studio
          </a>
        )}
      </div>
      <p className="mt-1 max-w-[280px] text-[11px] font-semibold leading-[1.4]" style={{ color: t.faint }}>
        Face recognition is trained predominantly on adult faces and is therefore less reliable at identifying
        children.
      </p>
    </div>
  );
}

function ErrorState({ t, onRetry }: { t: Theme; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-8 py-20 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.errorSoft, color: t.error }}>
        <IconGrid size={24} />
      </span>
      <p className="max-w-[300px] text-[13.5px] font-semibold" style={{ color: t.muted }}>
        Couldn’t load photos. Check your connection and try again.
      </p>
      <button type="button" onClick={onRetry} className="cursor-pointer rounded-full px-5 py-2.5 text-[13px] font-extrabold" style={{ background: t.brand, color: t.onBrand }}>
        Try again
      </button>
    </div>
  );
}

/**
 * The grid while the face filter moves it to a new set: the photos on screen
 * stay, dimmed and inert, under a small spinner, until the next set's first
 * page is in. A skeleton here flashed on every tap of the bar. Off, it is a
 * plain wrapper.
 */
function GridRefresh({ t, refreshing, children }: { t: Theme; refreshing: boolean; children: React.ReactNode }) {
  return (
    <div className="relative" aria-busy={refreshing || undefined}>
      <div
        className="transition-opacity duration-150"
        style={{ opacity: refreshing ? 0.45 : 1, pointerEvents: refreshing ? "none" : undefined }}
      >
        {children}
      </div>
      {refreshing && (
        <div className="pointer-events-none absolute inset-x-0 top-6 z-10 flex justify-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full" style={{ background: t.card, boxShadow: t.shadowSm }}>
            <span className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" style={{ color: t.brand }} />
          </span>
        </div>
      )}
    </div>
  );
}

/** A face selection whose photos are all gone: every chip counts photos the
 *  viewer can open, so this is only a race with a delete since the last sync. */
function FaceFilterEmptyState({ t, onClear }: { t: Theme; onClear: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-8 py-20 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: t.sunken, color: t.muted }}>
        <IconGrid size={24} />
      </span>
      <p className="max-w-[300px] text-[13.5px] font-semibold" style={{ color: t.muted }}>
        No photos with these people right now.
      </p>
      <button type="button" onClick={onClear} className="cursor-pointer rounded-full px-5 py-2.5 text-[13px] font-extrabold" style={{ background: t.brand, color: t.onBrand }}>
        Clear filter
      </button>
    </div>
  );
}

function BottomNav({
  t,
  active,
  hidden = false,
  onHome,
  onGallery,
  onLiked,
}: {
  t: Theme;
  active: "home" | "gallery" | "liked";
  /** Slid out below the screen: the guest is scrolling down the grid, or
   *  selecting (the action bar takes its place). */
  hidden?: boolean;
  onHome: () => void;
  onGallery: () => void;
  onLiked: () => void;
}) {
  const items = [
    { key: "home", label: "Home", icon: <IconHome size={18} weight={active === "home" ? "fill" : "regular"} />, on: onHome },
    { key: "gallery", label: "Gallery", icon: <IconGrid size={18} weight={active === "gallery" ? "fill" : "regular"} />, on: onGallery },
    { key: "liked", label: "Liked", icon: <IconHeart size={18} filled={active === "liked"} />, on: onLiked },
  ] as const;
  return (
    <div
      // `pb-3` alone puts the pill under the home indicator on a notched
      // phone. The inset is added to it rather than replacing it, so a device
      // without one is unchanged.
      className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-5 pb-3 transition-transform duration-[250ms] ease-out motion-reduce:transition-none lg:hidden"
      style={{
        paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom))",
        transform: hidden ? "translateY(calc(100% + 8px))" : undefined,
      }}
      inert={hidden}
      aria-hidden={hidden || undefined}
    >
      <div className="flex w-full max-w-[460px] gap-1 rounded-full p-1" style={{ background: t.card, boxShadow: t.shadow }}>
        {items.map((n) => {
          const on = active === n.key;
          return (
            <button
              key={n.key}
              type="button"
              onClick={n.on}
              data-tour={`nav-${n.key}`}
              className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-full py-2 text-[12px] transition-colors"
              style={{ background: on ? t.accentWash : "transparent", color: on ? t.brand : t.muted, fontWeight: on ? 700 : 500 }}
            >
              {n.icon}
              {/* Always named. The label used to appear only on the active tab,
                  which left two unlabelled glyphs and made the row jump as the
                  selected one grew and shrank. Weight and colour carry the
                  selection instead. */}
              {n.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ── helpers + icons ────────────────────────────────────────────────────── */

export function formatDate(epoch?: number | null): string | null {
  if (epoch == null) return null;
  const d = new Date(epoch);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
}

