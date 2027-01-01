# How bulk downloads handle failure

Code: `lib/download/`. Screen: `components/event/download/DownloadPlanModal.tsx`.

## The idea

A browser can fail to save a photo in ways nobody has listed. So we do not decide
what to do from the error's name. We decide from **the step that failed**:

| Step | What it means | What we do |
| --- | --- | --- |
| `fetch`, `read` | The network or the photo | Retry, wait for a visible tab, try once more at the end |
| `open`, `write`, `close` | The place we are saving to | Count it against the folder or ZIP file |

An error with a name we have never seen still happened at a known step, so it is
still handled. Names only refine three cases: permission refused
(`NotAllowedError`, `SecurityError`), disk full (`QuotaExceededError`), and
cancel, which is decided by our own abort signal and never by `AbortError`.

## The rules

1. **Open the file before fetching the photo.** A bad folder costs no data.
2. **The first photo that needs saving is the folder check.** Parallel saving
   starts after one photo is in, or after a network failure, which says nothing
   about the folder. There is no dummy test file.
3. **When to stop** (`FOLDER_STRIKE_LIMIT` is 3):
   - nothing saved, and 3 different photos failed at a file step: folder unusable
   - nothing saved, and permission refused: folder unusable at once
   - some saved, then 3 different photos in a row failed at a file step: folder lost
   - disk full: stop and say so. Another method would meet the same disk.
   - fewer than 3 photos asked for, all failed at a file step: unusable
   - anything less is one bad file. The rest carry on.
4. **Never replace a file this run did not make**, unless it is empty (0 bytes).
   A taken name becomes `name (2).jpg`. Clean-up only removes files we made.
5. **The guest chooses what happens next.** Browsers open a picker only from a
   tap, so nothing opens by itself after a failure. The next method gets only the
   photos still unsaved, and every photo keeps the name it had.
6. **The ZIP fallback is always a real plan** (`recovery.ts`), so the memory cap
   always applies. In memory if one ZIP fits; the "save ZIP to disk" picker only
   for a larger set, and never after a permission refusal or a failed disk ZIP.
   If no ZIP can hold the photos, offer the browser's own downloads where they
   are on (`NEXT_PUBLIC_NATIVE_PHOTO_DOWNLOAD`), and otherwise say how to go on.
7. **Handed over is not saved.** The page cannot see the browser's own downloads
   finish, so it never says those photos are saved.
8. **One picker at a time** (`picker-turn.ts`). A repeat tap while a picker is
   opening is ignored. After 5 seconds a tap counts again, so a picker that never
   appears cannot lock the guest out. "File picker already active" is never
   treated as a permission refusal.
9. **Nothing is loaded at download time.** The ZIP library ships with the page.
10. **What is remembered.** A folder, once a photo is in it; forgotten when it
    proves unusable. The browser, only when it refused permission and nothing was
    saved, for 30 days, cleared by the next folder save that works.

## Records and reports

- One download session per method that ran. A session whose guest went on to
  another method starts its `failure_reason` with `Switched method:`. Leave
  those out when working out the failure rate. Leaving on the recovery screen is
  a plain failure.
- A session can be finished only once, so a failed one is held until the guest
  chooses or leaves (`session-tracker.ts`).
- A report names the step, the original error, the method, and where the guest
  went next. The photo is only probed when the step was `fetch` or `read`.

## What we still cannot prevent

- We do not know which browser behaviour caused the original failures.
- A phone that kills the tab without telling the page leaves the session at
  "started", which the server counts as downloaded.
- When a photo's size is unknown, a repeat download cannot tell our file from the
  guest's own, so it saves another copy instead of risking theirs.
- A ZIP that fails while being written to disk can leave a 0 byte file behind.
- Browser downloads cannot be confirmed from the page.
- The tests use a fake folder. They show our rules hold, not that a given phone
  behaves. Test on real devices before trusting a new browser.

## Adding a download method

1. Write an engine in `engines.ts`. It takes `items` and returns an
   `EngineResult`. No browser or platform checks inside it.
2. Wrap each action in `during(step, …)` so failures carry their step.
3. Always return `unsavedIds`. Everything after it depends on that list.
4. If the destination can fail, return `stopped` instead of throwing.
5. Add the method to `planDownload` (keep it pure; the mobile app shares it), run
   it in `execute` in `useDownloadFlow.ts`, and decide in `recovery.ts` when to
   offer it.
6. Add tests with `fake-folder.ts`, including an error name you made up.
