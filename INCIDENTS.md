# Incidents

Nine problems found in Lead Desk 1.4.0, with how each was found, its cause, its fix and the test that guards it.

| # | Problem | Fixed in | Test |
|---|---|---|---|
| 1 | Daily summary misses early-morning leads | `5170ebf` | `test/digest.test.js` |
| 2 | "Leads today" is wrong and keeps changing | `5170ebf` | `test/stats.test.js` |
| 3 | Leads list is slow | `6456df8` | `test/leads-list.test.js` |
| 4 | Managers see the other team's leads | `8d56276` | `test/access.test.js` |
| 5 | Anyone signed in can open any lead by its ID | `8d56276` | `test/access.test.js` |
| 6 | Older notes show up blank | `5a18b35` | `test/migrations.test.js`, `test/seed.test.js` |
| 7 | One enquiry creates several leads and emails | `5a18b35` | `test/submissions.test.js`, `test/migrations.test.js` |
| 8 | The daily summary endpoint is public | `b58b955` | `test/digest.test.js` |
| 9 | Anyone can act as any user | `b58b955` | `test/auth.test.js` |

**How they were found.** All nine came from reading the code and comparing it with its own comments and the production notes in the README. There was no access to production logs or data, so the effects on production below are what the code would do there, not measurements.

**How the tests were checked.** For each problem, the fix alone was undone in a copy of the current code and its tests were run. Every problem had at least one test that failed without the fix and passed with it. The tests named below are those that failed.

Run the tests with `npm test` (Node.js 22.13 or later). The script used to be `node --test test/`, which failed with "Cannot find module" on Node 22.12, the version used here, before running any test. It now names the test files explicitly.

---

## 1. Daily summary misses early-morning leads

**How it was found.** In `digestWindow`, the end of the day had an explicit `+05:30` offset but the start did not. A comment said local midnight is IST midnight because the server is in Mumbai.

**Cause.** The start time was read in the server's own timezone. Lambda clocks use UTC by default in every region, including Mumbai. The window therefore began at midnight UTC, which is 5:30 AM IST, and leads from midnight to 5:30 AM IST were in no summary at all. On a developer machine set to IST the result was correct, which hid the problem.

**Fix.** The start time now has the `+05:30` offset too, so the server's timezone no longer matters (`server/lib/digest.js`).

**Test.** "digest covers the full IST day, including leads just after midnight" runs with the clock in UTC and checks leads on both sides of both midnights.

## 2. "Leads today" is wrong and keeps changing

**How it was found.** The count was a variable in `server/app.js`. The README says Lambda runs several copies of the API and shuts idle ones down.

**Cause.** Three faults in one counter:

- Each copy counted only the leads it had received, so the number depended on which copy answered.
- A restart set it back to 0.
- The day changed at the server's midnight (5:30 AM IST on a UTC server), and the reset only happened when a new lead arrived.

**Fix.** `/api/stats` counts leads in the database since midnight IST. The date helpers are in `server/lib/ist.js`.

**Test.** "leads today counts database leads since IST midnight" adds leads directly to the database, as another copy would, then moves the clock past UTC midnight and IST midnight.

## 3. Leads list is slow

**How it was found.** `GET /api/leads` ran queries inside a loop, and the README says each query is a round trip of about 10 ms.

**Cause.** An N+1 query: one query for the list, then one per lead for the note count and another for the owner's name. With the 400 seeded leads, an admin's request ran 669 queries, or roughly 6.7 seconds of waiting at 10 ms each. Locally there is no network delay, so it seemed fast.

**Fix.** One query joins `users` and `notes` and groups by lead. A request now runs 2 queries: one for the signed-in user and one for the list. The old and new responses were compared on the seeded data and were identical for all five users.

**Test.** "leads list has owner names and note counts, newest first, from one query" checks the content and order, and counts the queries.

## 4. Managers see the other team's leads

**How it was found.** The comment in `server/lib/access.js` says managers see every lead in their team. The code below it did something else.

**Cause.** `leadScope` handled `admin` and `manager` in the same condition and gave both an unrestricted filter.

**Fix.** Managers now have their own rule, `leads.team = ?`. Admins and members are unchanged.

**Test.** "the leads list shows each role only the leads they may see" checks an admin, both managers and both members.

## 5. Anyone signed in can open any lead by its ID

**How it was found.** While fixing problem 4, a search for uses of `leadScope` showed that only the list called it.

**Cause.** `GET /api/leads/:id` and `POST /api/leads/:id/notes` looked the lead up by ID alone. Changing the ID in the request was enough to read a lead, or add a note to it, in any team.

**Fix.** Both routes use a shared `findLead` helper that applies `leadScope`. A lead the user may not see returns 404, the same as one that does not exist, so the response does not reveal that it exists.

**Test.** "opening a lead and adding a note follow the same access rules" tries both actions for five users on four leads, and checks that refused notes are not saved.

## 6. Older notes show up blank

**How it was found.** The app shows `notes.content`, so the migration that filled that column (003) was checked. Its condition was the wrong way round.

**Cause.** Migration 003 added `content` and then ran `UPDATE notes SET content = body WHERE content IS NOT NULL`. The column was new, so every value was NULL and no rows matched. Notes written before 003 kept their text in `body` but had nothing in `content`. The seed script had a similar fault: it filled only `body`, so sample notes were blank too.

**Fix.**

- New migration `004_backfill_notes_content.sql` copies `body` into `content` where `content` is NULL or empty. 003 was not edited, because it has already run in production and would not run again.
- `server/seed.js` fills both columns.

No text was lost. `body` must not be dropped until 004 has run in production.

**Tests.**

- "migration 004 fills in missing note content and keeps existing content" starts from a database with only 001 to 003 applied, as in production.
- "seeded notes have text in the content column" runs the real seed script.

## 7. One enquiry creates several leads and emails

**How it was found.** The README says mobile users often tap Send more than once. The form sends a `submission_id`, and the server saved it but never checked it.

**Cause.** Nothing stopped two leads having the same `submission_id`. The thank-you email was also sent before the lead was saved, so every tap sent an email, and a failed email meant the lead was lost.

**Fix.**

- New migration `005_unique_submission_id.sql` adds a unique index. A check in the code alone would not be enough, because two taps can reach different copies of the API at the same moment.
- A repeated tap returns the original lead's ID with a success response and sends no email.
- The lead is saved first. If the email then fails, the error is logged and the lead is kept.

Existing duplicate leads were not deleted. The first keeps its `submission_id`, and the later ones have theirs cleared so that the index can be created.

**Tests.**

- "repeated taps with one submission_id create one lead and one email"
- "a failed thank-you email still saves the lead"
- "migration 005 keeps every existing lead and makes submission_id unique"

## 8. The daily summary endpoint is public

**How it was found.** Each route in `server/app.js` was checked for a user check. `POST /api/internal/digest` had none.

**Cause.** The word "internal" was only part of the address. Anyone who could reach the API could send the summary email to the sales head, and the response contained the names and email addresses of yesterday's leads.

**Fix.**

- The scheduler must send a secret that matches `DIGEST_SECRET`. If that variable is not set, every call is refused.
- The dashboard button uses a separate route, `POST /api/digest`, which accepts only admins and returns just the date and count.

**Tests.**

- "the scheduler endpoint refuses callers without the right secret"
- "the scheduler endpoint refuses everyone when no secret is configured"

## 9. Anyone can act as any user

**How it was found.** The server took the user's ID from the `x-user-id` header with no proof. This was described in the README as how the app worked, but it meant the access rules in problems 4 and 5 could be bypassed by sending an admin's ID.

**Cause.** There was no authentication. The public `/api/users` route also listed every user's ID and role.

**Fix.**

- Users sign in with an email and password, stored as a salted scrypt hash (migration `006_user_passwords.sql`).
- The server sets a signed, HTTP-only cookie that lasts 12 hours, and checks it on every protected request. The `x-user-id` header is ignored.
- The user's role and team are read from the database on each request, so changes apply at once.
- `/api/users` and `/api/stats` now need a signed-in user.

**Tests.**

- "signing in sets a protected cookie that works on later requests"
- "protected routes refuse requests without a valid session"
- "altered, wrongly signed and expired tokens are refused"
- "role changes and removed users take effect on existing sessions"

---

## Before deploying

1. Set `SESSION_SECRET` (at least 32 random characters) to the same value on every copy of the API, and set `DIGEST_SECRET`.
2. Make the scheduler send `Authorization: Bearer <DIGEST_SECRET>`, or the 9:00 AM summary will stop.
3. Run migrations 004 to 006 before the new code takes traffic.
4. Set a password for each user. Nobody can sign in until this is done. `npm run set-password` opens a local SQLite file, so it must first be pointed at the hosted database.

## Still open

- There is no limit on failed sign-in attempts.
- Users cannot change or reset their own password, and changing one does not end existing sessions.
- `GET /api/leads` returns every lead the user may see, with no paging.
