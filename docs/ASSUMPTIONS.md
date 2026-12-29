# ASSUMPTIONS

Simplest option chosen where the brief is silent. Flag any you want changed.

1. **Stack:** default stack from the brief, unchanged. Node 20+, Postgres 16, Prisma.
2. **Hosting:** one VPS running Docker Compose; Caddy for HTTPS (auto Let's Encrypt). Domain supplied by the company.
3. **Password hashing:** argon2id. Login is username + password only. TOTP is **optional and off by default** (an ADMIN can enable it per user later); login rate limiting and session timeout still apply.
4. **Session:** 30 min idle / 12 h absolute timeout, configurable in settings.
5. **Roles:** one role per user. SUPERVISOR sees only trips where they are the assigned supervisor.
6. **Phone format:** `^07[3-9]\d{8}$` for Iraqi mobiles (validated, normalised); emergency contact uses the same rule, with a looser international fallback.
7. **Money:** superseded by the Phase 3 and "USD only" decisions below: bookings are priced in whole USD; dinar payments are converted at the rate typed on the payment.
8. **Mahram rule:** women travelling without a mahram is normal for the company, so the warning is **off by default**. If enabled in settings it is a non-blocking warning, and a woman in a عصبة (companion group) is exempt.
8b. **عصبة (companion group):** unrelated pilgrims (typically ~4 women) housed and seated together. Membership is per trip and set at rooming/trip time, not at registration. Treated like a family by auto-assign and seat adjacency.
9. **Passport expiry warning:** expiry < return date + N months (default 6).
10. **Soft delete** for Pilgrim, Agent, Hotel, Trip, Booking; unique passport applies across soft-deleted rows too (restoring is the right way to reuse).
11. **Documents:** JPEG/PNG/PDF; images resized to max 2000 px long edge and re-encoded (sharp); max 8 MB before compression; stored under random keys, served only via `/api/documents/[id]` after a permission check. Virus scanning out of scope.
12. **Bookings in Phase 1:** a minimal Booking (pilgrim × trip, status, agent, room type optional, no price) exists so seats/manifests work; pricing and payments arrive in Phase 3 without schema rework.
13. **Seat map:** standard 2+2 bus layout, seat count per bus configurable; air trips use ticket/PNR text, no seat map.
14. **Names on manifests:** English name printed exactly from the four passport name fields.
15. **PDF:** A4, generated server-side through headless Chromium with a bundled Arabic font (Noto Naskh Arabic + Noto Sans for Latin) so it works offline in Docker.
16. **Excel:** import accepts `.xlsx` only (not `.xls`/CSV) up to 5 MB / 5,000 rows per run. Exports use RTL sheet view.
17. **Partner template:** placeholder with columns for passport data, DOB, gender, mahram, Nusuk group no.; real layout later = DB edit.
18. **Backups:** daily `pg_dump` + tar of documents, encrypted with `age`, kept 14 days locally and copied via rclone to a second location (S3-compatible bucket or another server). Restore tested once with a script in `deploy/backup/`.
19. **Languages:** UI Arabic only; English appears only in passport fields and hotel-facing outputs.
20. **Hajj:** `programType` enum includes only `UMRAH` now; adding `HAJJ` is an enum migration plus program-specific rules, no table changes.
21. **Nusuk:** no integration; only stored numbers and Excel export.
22. **Time zone:** all display in `Asia/Baghdad`; trip dates are plain dates (no time zone).

## Decisions that are expensive to reverse — please confirm
- **A.** (resolved) Hosting: company VPS with Docker Compose.
- **B.** (resolved) No mandatory 2FA; username + password.
- **C.** (resolved) Mahram warning off by default; عصبة supported.
- **C2.** (resolved) Max عصبة size is 4, so it always fits one quad room. The limit is a setting (default 4); rooming still warns if a group is larger than the largest room.
- **D.** (resolved) A pilgrim cannot be on two trips at once: warn only when date ranges actually overlap. Back-to-back trips (leaves on one, returns, then goes on the next) are normal and not flagged. The same overlap rule applies to the trip supervisor.

## Deviations from PLAN.md made during Phase 1
- **Auth:** custom DB-backed sessions (httpOnly cookie, sha-256 token hash, idle/absolute timeout, login lockout) instead of Auth.js — simpler and gives instant revocation. TOTP via `otplib` is implemented but off by default.
- **Audit:** an explicit `auditChanges()` helper called inside the same transaction as each pilgrim update/import update, instead of a Prisma extension. Booking/payment auditing arrives with Phase 3.
- **Groups:** companion/family seating groups are per-trip `BookingGroupMember` rows created from the trip page.
- **Versions:** Next 15.5, Prisma 6.19, otplib 12, TypeScript 5.9.

## Phase 2 decisions
- **No Nusuk contracts:** no HotelContract table, no "no housing without contract" rule, no contracted-beds warnings. The partner Excel export is deferred with them.
- **Rooms** are created per trip and city from the trip's hotel; the bed warning compares real beds with booked pilgrims.
- **Stay dates** are computed from departure date, nights per city and which city is first (`Trip.firstCity`, default Madinah).
- **Rooming rule:** a man and a woman may share a room only if they share a family/عصبة group on that trip. Drag-and-drop and the select fallback both go through the same server check.
- **Templates (`Program`)** copy name, transport, nights, hotels, capacity and bus count; prices come with Phase 3.
- **Supervisor phone** is stored on the user and printed on ID cards.

## Phase 3 decisions (money)
- **Pricing:** one price per room type per trip (not per agent), in USD; staff can override the price of a single booking. Prices are whole dollars.
- **Currency:** a booking is priced in USD. The pilgrim may pay in dinars: each payment stores the original amount, the exchange rate typed at payment time (dinars per dollar) and the dollar value credited. The balance is always shown in the booking currency. `usdRate` in settings is only a suggestion pre-filled in the form (default 1400 — change it).
- **Guards:** a payment cannot exceed the remaining balance (catches typos); a refund needs a reason and cannot exceed what was paid; payments need a price on the booking; no payments on cancelled/moved bookings.
- **Receipts:** sequential integer (`Payment.receiptNo`, database sequence). A rolled-back insert can leave a gap in the numbering; receipts are never deleted.
- **Cancellation:** requires a reason, frees seat and rooms, optionally records a refund; unrefunded money stays with the company.
- **Move to another trip:** creates a new booking on the target trip carrying price and visa data, re-points the payments to it, and keeps the old booking as `MOVED` (history).
- **Agent statement:** commission is a fixed USD amount per non-cancelled pilgrim (see C6 v2). Due to company = price − commission − net money received. Cancelled bookings add no price/commission. (The original percent / wholesale rules were removed in the "USD only" change.)
- **Audit:** price/room type changes and every payment (amount, currency, rate, credited value, receipt no.) are written to the audit log.
- **Who:** only ADMIN and ACCOUNTANT see or edit prices and payments; moving a pilgrim between trips needs `bookings.write` (ADMIN/REGISTRATION).

## Optional trip fields (branch claude/optional-trip-fields)
- **Trip code (رقم الرحلة), departure date (تاريخ الذهاب) and return date (تاريخ العودة) are optional**, for land and air trips. Empty input is stored as `NULL` (migration `optional_trip_fields`), never as an empty string. No warning, reminder or block appears when they are empty.
- **Unique only when filled:** `Trip.tripNo` keeps its unique index; PostgreSQL allows many `NULL`s.
- **Still validated:** a filled date must be DD/MM/YYYY, and when both dates are filled the return cannot be before the departure (`parseTripIdentity`, server side).
- **Skipped silently for trips missing dates:** passport-expiry warning (no return date) and the overlapping-trips warning (either date missing).
- **Display:** lists sort undated trips after dated ones; an uncoded trip is shown by its name (`tripLabel`); a missing date prints "غير محدد" on screens and is left out of printed header lines (`joinMeta`).
- **Editing:** the trip page has a small form to fill or clear the three fields; each change is written to the audit log (entity `Trip`).
- **Not changed:** flight and ticket numbers, every other date, other validation rules and permissions.

## UX batch (branches claude/ux-dates-booking-search → claude/ux-buses → claude/ux-smart-import)
- **Dates:** every DD/MM/YYYY input adds the slash while typing (`DateInput`, `src/domain/dateMask.ts`).
- **Trips for a pilgrim:** a new pilgrim must be saved with ≥1 trip (atomic); the profile has "إضافة لرحلة" (multi-select). Overlapping dates are always allowed (warning only); the same trip twice is skipped.
- **Search:** header live search over pilgrims (AR/EN name, passport, phone), trips, agents, hotels; Arabic-normalised; supervisors only see pilgrims/trips of their own trips.
- **Trip page popup:** "إضافة معتمر" searches by name/passport/phone, shows his other/previous trips, adds to this trip only.
- **Buses (land):** bus 1 opens with the trip; a new booking takes the lowest free seat of the first *unnamed* bus; when all unnamed buses are full the next numbered bus opens (same seat count). A bus with a name (`Bus.name`) is manual and never auto-filled. Deleting a bus with pilgrims is refused ("انقل المعتمرين أولاً"); pilgrims move between buses in bulk, groups together. Air trips unchanged.
- **Import:** a trip is chosen at import time. Header row, sheet and columns are detected automatically (header text first, then cell content); full names are split; dates/gender/nationality/phones are normalised; near-empty rows are ignored; an invalid phone is dropped with a note instead of blocking the pilgrim. Passports already registered are added to the chosen trip without changing their data (option: update data, or skip); those already on the trip are skipped. Visa number, mahram/relation, group, age, client, hotel/room and E-number columns are ignored. No external AI service is used.

## UX batch 2
- **Pilgrim form:** one "الاسم الثلاثي" box (first, father, grandfather; compound names like "عبد الله" kept together) + surname box; English names stay as separate boxes. A two-word name is accepted (grandfather empty); one word is rejected. Phone: digits only, hard limit 11.
- **Trips list:** edit (name, code, dates, capacity, status, nights, supervisor; transport type fixed) and delete. Delete is always allowed: the trip is soft-deleted, its active bookings are cancelled ("حذف الرحلة"), payments stay in the records; audited.
- **Pilgrims list:** grouped by trip with a divider (name, dates, count); a pilgrim on two trips shows under both; "بدون رحلة" last.
- **Family head:** every FAMILY group has one head (`BookingGroupMember.isHead`). Each member keeps his own booking and price; `/families/:groupId` shows the sum. A family payment is split over the members' bookings (head first, each up to what he owes), each member getting his own receipt. Family groups are not limited to the companion-group size.
- **Accommodation:** when adding a pilgrim to a trip (popup) and from the trip row, set his own hotel per city (default = the trip's hotel), room type and room number; the room is created in that hotel if new; refused if the room belongs to another hotel/type, is full, or mixes men and women outside a shared group. Room type also sets the trip's price when the booking has none. Auto-assign on the rooming board respects each pilgrim's chosen hotel.

## Nov 2026 change batch (branch feat/nov-2026-changes)
- **C1 trip code/dates optional:** already implemented (migration `optional_trip_fields`); verified by `e2e/phase4`, `src/server/trips-optional.test.ts`; no gap found.
- **C2 removed:** visas (UI, actions, dashboard, outputs), document uploads and the document route, the pilgrim ID card, the missing-items list; database columns/tables and the storage volume are kept. "Ready to travel" = active booking **and** passport number entered (`src/domain/readiness.ts`). The `documents.*` permissions are gone from the matrix.
- **C3 passport/phone:** `Pilgrim.passportType` (IRAQI default, FOREIGN). Passport is normalized (spaces, Arabic/Persian digits, uppercase) and stored normalized; Iraqi `^[A-Z][0-9]{8}$`, foreign `^[A-Z0-9]{6,12}$`; choosing FOREIGN is audited. Phones (pilgrim, emergency, agent, driver, car, supervisor, company): Iraqi `07` + 9 digits or Saudi `05` + 8 digits, `+964/00964/+966/00966` become `0`; stored normalized. The old "11 digits only" input limit was replaced by this (a `+964…` number is longer while typing). In the import an invalid phone is dropped with a note (the pilgrim is still imported) and Excel's missing leading zero is restored.
- **C4 save buttons:** `حفظ` returns to the list as left (`returnTo`, internal paths only), toast + 3 s row highlight; `حفظ وإضافة جديد` opens an empty form that keeps the trip(s) and agent. A failed save keeps everything typed.
- **C5 trip order:** `TRIP_ORDER` = `createdAt desc, id desc` is the only order in lists/pickers/dashboard/pilgrims list. This **replaces** the earlier "undated trips last / by departure date" ordering.
- **C6 accounts:** `/accounts` (all roles). Due = prices of ACTIVE bookings; received = payments − refunds of ACTIVE and CANCELLED bookings (what the company kept stays received); remaining = due − received. Money is USD (bookings are priced in USD). Period filter by trip creation date (cards, trips, pilgrims, agents) and by payment date (log). Payment `source` DIRECT/AGENT (+ agent required). Agents tab: "via agent" = AGENT payments naming that agent; "direct" = DIRECT payments on that agent's bookings; remaining = due − everything paid on his bookings. Permissions: every role views and records payments (`payments.view`, `payments.record`); refunds/cancel and price edits stay with ADMIN and ACCOUNTANT (`payments.write`, `prices.write`). There is no "edit/void payment" feature today, so none was added; refunds (reason required, audited) are the way to reverse money. This replaces the rule that REGISTRATION/HOUSING/SUPERVISOR cannot see prices and payments.
- **C7 office rooms:** `SINGLE` (سنكل, 1 bed) everywhere room types are used (the import has no room-type column, so nothing to add there). `Agent.roomCode` (1–2 lowercase letters, unique, optional, set on the agents page). `OfficeRoom` / `OfficeRoomMember`, unique `(trip, code, seq)` also for plain numbers. Automatic assignment on new/reactivated bookings, imports (at the end, same transaction), trip moves; a cancelled booking frees its bed and the room keeps its number; gender/room-type changes only raise the warning `الغرفة لا تناسب المعتمر`. Agents are kept apart by "segment": one agent on air trips, one single-agent bus on land trips (mixed bus = plain numbers). An empty room is reused only by someone who gets the same label prefix. Default capacity setting `officeRoomCapacity` (4). Permissions: ADMIN/REGISTRATION/HOUSING view and edit, SUPERVISOR views (own trips), ACCOUNTANT none; renumber is ADMIN only. The internal print (`/api/trips/:id/office-rooms/print`, A4 landscape, 18 slots, slot 18 = summary) is the only output with office room data; `src/officeRooms/leak.test.ts` fails if any other output (or its view-model) mentions a room, or if `src/outputs` imports office room code.
- **Choosing the office room when adding a pilgrim:** an optional "غرفة المكتب الداخلية" field (e.g. `1` or `a3`) in the add-pilgrim popup, the new-pilgrim page, the profile "add to trips" and the trip-row editor. Empty = automatic. A typed label puts the pilgrim in that room (created if missing; MANUAL placement), so everyone given `1` is together; a full or locked room is refused and nothing is saved. A room someone was put in by hand keeps its label.

## v2 batch (same branch feat/nov-2026-changes; Hay'a files received 10 Nov)
- **C2 (v2):** governorate removed (column kept); the hotel rooming board and its auto-assign are gone — office rooms are the only rooming. The hotel rooming *outputs* and the accommodation fields built earlier stay until C6/C8/C9.4 replace them.
- **C3 (v2):** passport box hard limit 9 (Iraqi) / 12 (foreign); phone boxes keep at most 11 digits after normalising pasted values (`+964…`, Arabic digits). Mother's name required, Arabic surname optional (stored as empty). Role per bus (`متعهد/سايق/مساعد سايق`) is a select (one value per pilgrim) on the booking: one of each per bus is enforced when set, when seated by hand and when moved between buses; air trips (no bus) are unrestricted.
- **C4 (v2):** Enter = "حفظ وإضافة جديد" (not in notes boxes). The new form keeps trip(s), agent, hotel, room type (and food / تصريف when they exist) through a `keep` parameter; personal fields are empty. "رب الأسرة" checkbox and "تابع لرب أسرة" picker per trip (reusing the FAMILY group + head), a third button "حفظ وإضافة فرد للعائلة" links the next pilgrim to the head just saved. Head tag 🏠 next to names (pilgrims list, trip list, office rooms, search). Changing a pilgrim's agent moves his active bookings (commission follows), is audited, and a coded office room whose agent no longer fits only shows the warning.
- **C5 (v2):** `Trip.archivedAt` (migration `trip_archive`). Archive: ADMIN and ACCOUNTANT (`trips.archive`), unarchive: ADMIN only; both audited. Archived trips are hidden from the trips list (filter «الأرشيف»), every picker, dashboard, search and the add-pilgrim flows; they stay in accounts (with a «إخفاء الرحلات المؤرشفة» filter). An archived trip opens read-only (write controls hidden; trip edit, accommodation and add-pilgrim refuse on the server; other trip actions are only hidden in the UI). In a trip: agent column (name as stored), a 📝 icon with the pilgrim's notes (the pilgrim's health notes, visible to roles that see health data) and a «لديهم ملاحظات» filter; one debounced search box over names (AR/EN), mother, passport, phone, agent, hotel and office room label (Arabic digits and case ignored).

### C6 (v2): hotels & prices, بدون سكن, food, تصريف, fixed commission
- Madinah hotel is fixed per trip (central-area hotels) and never changes a price. The Makkah hotel is chosen per pilgrim from the trip's priced list (`TripHotel`); a room type (single…quint) applies to both cities and the price comes from the hotel's own table (`TripHotelPrice`).
- Existing `TripPrice` rows were migrated into one `TripHotel` per trip (the trip's Makkah hotel, or a placeholder hotel "غير محدد" when none); the old table is kept untouched but no longer used by the UI. Existing bookings with a price were linked to that hotel.
- Saving the price table does NOT change existing bookings unless "تطبيق على المعتمرين الحاليين" is ticked; a hotel that still has pilgrims cannot be removed. Every save is audited.
- Price is recomputed when hotel / room type / بدون سكن / تصريف changes in the accommodation form; manual price edits on the booking page stay until one of those fields is saved again.
- بدون سكن: fixed price per hotel; requires the pilgrim to be in a family on the same trip whose head is on the same Makkah hotel; no hotel bed is used (room numbers of hotels are no longer typed per pilgrim — C8 handles hotel room numbers on office rooms).
- تصريف (air trips only): trip amount; "تصريف المعتمر" adds it to the pilgrim's price (`sarfAmount` is stored), "تصريف الشركة" adds nothing.
- Food: trip default (`foodDefault`) copied onto new bookings (`withFood`); never affects price.
- Agent commission is now a fixed USD amount per non-cancelled pilgrim: the agent's override on the trip, else the trip amount, else 0 ("غير محدد"). The old percentage / wholesale columns were dropped later (see "USD only" below). Commission never exceeds the pilgrim's price.
- Moving a pilgrim to another trip keeps his price but clears the hotel link (the hotels belong to the old trip).

### C8 (v2): office rooms by hotel
- `OfficeRoom.tripHotelId` is the priced Makkah hotel its members share (existing rooms were back-filled from their first member). Only pilgrims of the same hotel share a room; empty rooms are reused only by the same hotel.
- A "بدون سكن" pilgrim is placed in the room of a housed member of his family (his head) and never counts toward capacity or empty beds; he is left out of hotel lists.
- Hotel's own room numbers (`makkahHotelRoomNo`, `madinahHotelRoomNo`) are typed on the office-room card.
- When the add-pilgrim forms carry hotel/room type/family data, the office room is assigned AFTER those are applied (family first, then accommodation), so the first assignment already sees the hotel, type and family. Later changes to hotel, type, gender or agent never move anyone — the card shows «الغرفة لا تناسب المعتمر».
- Hotel room numbers on cards are free text (max 20 chars); no uniqueness check.

### C9 (v2): outputs
- New trip pages: `/trips/<id>/prints` (tab المطبوعات, groups بر / جو / الهيئة / التسكين) and a tab bar. «الباصات والمقاعد» is the existing buses section of the trip page (anchor `#buses`) with the per-bus 2+2 seat map pages — it was not split into a new page.
- Hay'a manifest: one file per bus, filled from `src/outputs/templates/haya_manifest.xlsx` with jszip (port of `docs/reference/fill_haya.py`): only `sheet1.xml` changes; all other parts stay byte-identical. >50 people append rows after row 68 with row 68's styles. Age groups from the birth date on the departure date (under 2 infant, under 12 child). Madinah hotel = the trip's fixed hotel; Makkah hotel = the hotel(s) of the bus riders. New trip fields: transport company, departure governorate, route, sequence (edited in the trip page).
- Hotel rooming lists are built from office rooms and show only the hotel's room number (blank when not typed); the leak test now allows `outputs/viewmodels.ts` to read office rooms but forbids it from touching `roomLabel`/agent codes.
- Tickets list is one list per trip (tickets are not tied to a flight in the data model), with the تصريف choice.
- Internal rooming PDF additions: head-of-family tag, بدون طعام / بدون سكن marks, hotel name on the card when the trip has several hotels (rooms grouped by hotel); Excel export `?format=xlsx` of the same endpoint.

### Price fix (Nov 12): hand-typed prices are protected
- Found by reproduction: «apply to existing» in the hotel price table re-priced every booking (overwriting prices agreed by hand); the booking page's «empty = trip default price» read the OLD per-trip price list (and, with no room type, took an arbitrary row of it).
- `Booking.priceManual` marks a price typed by hand (set when an amount is entered on the booking page, cleared when it is left empty = back to the hotel table incl. تصريف المعتمر). Accommodation saves and «apply to existing» never touch a manual price. The migration marks every existing priced booking whose price differs from its hotel-table price as manual.
- The booking page now shows the table price (hotel, room type, + تصريف) next to the current price and warns when they differ.

## UX improvements (branch feat/ux-improvements)
- **Phone navigation:** below 768px the top menu is replaced by a bottom bar (الرئيسية, المعتمرون, الرحلات, الحسابات) plus «المزيد» with every other section the role may open. The top bar is unchanged on desktop.
- **Trip page order:** counters → pilgrim list → buses → «إعدادات الرحلة» (code and dates, hotels, hotel prices, commission, Hay'a data). The settings section is open on a trip with no pilgrims and closed otherwise; roles with neither edit nor money rights do not see it.
- **Numbers:** capacity 0 shows «حدد السعة»; over capacity shows by how many; vacancies are never negative; a negative remaining balance is «زيادة مدفوعة» in green (`src/domain/labels.ts`).
- **Destructive actions:** cancel booking, refund, remove from trip, dissolve group and delete bus ask for confirmation (delete/archive trip already did).
- **Dashboard «يحتاج انتباهك»:** counts passports expiring before today + the passport-months setting (on bookings of upcoming trips), pilgrims without an office room, bookings without a price (only roles that see money) and trips over capacity. Every count uses the same rule as the pilgrims-list filter it links to.
- **Pilgrims list:** sort (name, passport, expiry), quick filters, trip and agent filters; all in the URL and whitelisted (`src/domain/listParams.ts`). The sticky header only applies from md up.
- **New-pilgrim form:** trip section first, section menu, required fields before optional ones (optional fields stay visible, not collapsed), and an English-name *suggestion* (never overwrites typed text). All field names are unchanged.
- **Price preview** uses the same `computePrice` as the server and is only passed to roles that can see money on the trip page.
- **Phone cards:** tables with class `rt` become cards below 768px; the cell titles are copied from the header by `CardTables`. Wide tables elsewhere (trip pilgrim list, hotels, agents) still scroll sideways — not converted.
- **Known gap:** the trip page's own pilgrim table and the bus/seat pages were not converted to phone cards.

## Easier rooming and daily work (branch feat/easier-rooming)
- **Rooming screen:** search (name, passport, agent, room), filters (hotel, category, status) and a cards/table switch. Pilgrims are ticked and moved from a bottom bar (works on touch); dragging still works on a computer. «غرفة جديدة لهم» takes the hotel and room type of the first ticked pilgrim and refuses when the type's capacity is smaller than the selection. A move is MANUAL, so «وزّع المعتمرين تلقائياً» never undoes it. Moves are all-or-nothing and refuse locked rooms.
- **Hotel room numbers** save when the field is left (no save button); both numbers of a room are sent together.
- **Trip bulk bar:** appears when pilgrims are ticked; group as family/companions, set hotel / room type / housing / food / تصريف for all, or set transport. A field left on «بلا تغيير» is not touched; any failure rolls everything back and names the pilgrim.
- **Checklist:** dates (optional), hotels and prices, pilgrims, hotel + room type per pilgrim, rooms, seats (land) or flight (air). Only non-optional steps count toward «جاهزة».
- **«معتمر جديد» on a trip page** opens `/pilgrims/new?trip=<id>` with that trip already chosen and returns to the trip afterwards.

### Money hardening (Nov 14)
- **Payments are atomic and serialised per booking:** `addPaymentTx` locks the booking row (`SELECT ... FOR UPDATE`) and re-reads the balance, so two simultaneous payments cannot overpay. Cancel + refund, and a family payment over several members, each commit as one transaction. The exchange rate must be a whole number. A price cannot be set below what was already paid (refund first); "apply to existing" skips such bookings.
- **USD only:** every booking is priced in USD (`setBookingPrice` has no currency; a database CHECK enforces `priceCurrency = 'USD'`). Payments may still be taken in dinars and are converted at the rate typed on the payment. The migration refuses to run if a dinar-priced booking exists (convert it and its payments' credited values by hand first).
- **Legacy commission removed:** `Agent.commissionType` / `commissionValue` and the `CommissionType` enum are dropped; the agents form and pages no longer show them. Commission is only the fixed per-pilgrim amount. The old per-trip `TripPrice` table is no longer read anywhere (the table and its rows are kept, unused); an empty price on a booking without a priced hotel is refused with a message.
- **Receipts are snapshots:** `Payment.tripId` and `Payment.bookingPrice` store the trip and the booking price when the payment was recorded, so a reprinted receipt of a pilgrim who later moved trips or was re-priced still shows what applied that day ("remaining after this receipt" uses the snapshot price). The migration back-filled existing payments (payments made before a move use the booking he moved from; a pilgrim moved more than once, or into a previously cancelled booking, may show the wrong earlier trip).
- **Payments log:** 100 rows per page; the cards (count, received, refunded, net) are totals of everything the search/period matches, not just the visible page.

### Cents, commission timing, period filters (Nov 14)
- **Cents everywhere:** every money column (prices, hotel tables, بدون سكن, تصريف, commissions, payment amounts, the receipt price snapshot) is `DECIMAL(14,2)`; existing whole values were kept as they were. The app's database client (`src/server/db.ts`) returns them as plain JS numbers (a query hook converts Decimal in place; a type-only result-extension client gives the `number` types), so no code handles Prisma `Decimal` objects. Do NOT switch to a Prisma result extension at runtime: its records carry a hidden symbol property and React refuses them when passed to Client Components. An amount is valid when it has at most 2 decimals (`isMoney`); sums are rounded with `round2`; the exchange rate stays a whole number (dinars per dollar). The overpayment guard has no slack beyond float noise (a payment can no longer exceed the balance by a cent). The family split works down to the cent, which removes the old "fraction left behind" failure with dinar payments.
- **Commission timing (decision: keep):** the agent's commission counts for every non-cancelled booking as soon as it is booked, whether or not the pilgrim has paid. Cancelled bookings add none; it never exceeds the booking price.
- **Period filters:** unchanged on purpose. Cards and the trips/pilgrims/agents tabs use the trip's creation date; the payments log uses the payment date. The Accounts page now says so whenever a period is selected.
- **Converting old dinar-priced bookings:** `deploy/convert-iqd-bookings.sql` (dry run by default; `-v rate=<dinars per dollar>`, `-v apply=1` to apply) converts bookings priced in IQD and their payments to USD in one transaction. Run it BEFORE deploying the "USD only" migration, which refuses to run while any IQD-priced booking exists. Back up first.
- **Moves take the booking lock too:** `moveToTrip` locks the booking row like payments, cancels and price edits do, so a payment recorded during a move waits and then travels with the pilgrim instead of staying on the old (MOVED) booking.
- **e2e status (Nov 14):** all 33 specs pass. The older failures were stale steps (opening a trip by its number text instead of the row link, the accommodation popover that now closes after saving) and one race in the archive spec (it waited for a URL it was already on). The suite shares one database across tests and the dev server slows down over a long run, so a single slow navigation can very rarely fail a spec that passes on its own: rerun that spec before suspecting the code.

### Deleted and archived trips (Nov 14, decisions)
- **Deleted trips:** deleting stays always allowed. Money kept on a deleted trip (paid and not refunded) still counts in Accounts (received, trips and pilgrims tabs, with a «محذوفة» chip), so Accounts, the agent statements and the payments log all say the same. A deleted trip whose bookings hold no money is left out of the lists. It never adds anything to "المطلوب" (its bookings are cancelled).
- **Archived trips:** payments and refunds can still be recorded (old debts get settled late). The booking's price, cancellation and moving it to another trip are refused (message: archived trip, view and print only), and the booking page hides those forms. Nobody can be moved INTO an archived trip. Unarchiving (admin) reopens everything.

## Rooming additions (Nov 2026)
- Room types سداسية (SEXT, 6 beds) and سباعية (SEPT, 7 beds) added everywhere السنكل…الخماسية exist (price table, forms, bulk bar, rooming, prints). Additive migration only.
- A room can carry an optional name (`OfficeRoom.note`, ≤ 40 chars): saved on blur, shown beside the room type, in the internal PDF and Excel. Internal only.
- The internal PDF names the hotel on every room (not only when the trip has several hotels). Hotel lists sent outside still never carry internal numbers or names.
- Excel of the internal rooming is one click on the rooming screen (same file as the prints tab).
- A pilgrim's Makkah hotel can be changed alone from the rooming screen (trips with more than one priced hotel). The price is recomputed unless it was typed by hand; an automatically placed pilgrim leaves his old room and is placed again in a room of the new hotel; a family is gathered again.

## «ارتباط» (Nov 2026)
- A link joins any number of pilgrims of ONE trip (brothers, spouses, father and son…) under one colour; they may sit in different rooms. It is only a visual marker: it never moves anyone, never touches prices, rooms or seats.
- Made from the ticked pilgrims on the trip page (bulk bar «ارتباط…») or the rooming screen («ربط (ارتباط)»); optional short note (e.g. أخوة). Linking people who already have links merges them into one. A link with fewer than two live members is not shown (and is deleted on «فك الارتباط»). Requires the bookings.write permission. Every change is audited (entity BookingLink).
- Colour = the lowest of 10 palette colours not used by another link of the trip (distinct from the room category colours).

## Internal rooming in the office's Excel template (Nov 2026)
- «تصدير Excel» of the internal rooming now fills the office template (`src/outputs/templates/office_rooms.xlsx`, only cell values/styles written): 16 rooms per sheet, a further sheet per 16. A row is inserted above each band: the hotel name sits in a cell of its own on top of its room (in the hotel's colour; the template's legend colours for its known hotels, spare colours for others). Room label + type in the header row, the room's own name (if any) in the green box below, names in the rows, statistics panel (rooms, people, per type incl. سداسي/سباعي) with formulas and cached values, notes area untouched.
- A pilgrim in an «ارتباط» has his name cell tinted with the link colour; the colours are listed under the notes box.
- A 7-bed room has one row too few in the template: its last two names share the last row (« + »). The old one-row-per-pilgrim sheet stays available as `?format=xlsx&layout=list`.
- Order of rooms = the PDF's order (printOrder). Not verified in desktop Excel itself (checked with LibreOffice, ExcelJS and openpyxl).

## Accounts screen and the agent's commission (Nov 24)
- In الحسابات → المعتمرين and → الوكلاء, a pilgrim booked through an agent is due **price − the agent's fixed commission** (475 − 25 = 450), the same figure as the agent statement («المستحق للشركة بعد العمولة»); the gross price and the commission are shown under it. «الباقي» there is after the commission. Pilgrims without an agent, the top cards (company totals) and the trips tab stay gross.
- A pilgrim who paid the company directly the full price therefore shows «زيادة مدفوعة» equal to the commission: that amount is the agent's, as on his statement.

## «بدون طعام» discount (Nov 2026)
- Optional per trip (`Trip.noFoodDiscount`, USD, cents allowed; empty = none), set in «إعدادات الرحلة» next to the default food option. A pilgrim whose food is «بدون طعام» is priced **hotel price (+ تصريف) − that amount** (never below 0); with food, nothing changes.
- The price follows when the food option of a pilgrim changes (single edit, bulk, new pilgrim live price line) and on «إعادة حساب الأسعار». Saving the amount can also re-price the current pilgrims (tick box «تطبيق على المعتمرين الحاليين»); hand-typed prices are never touched.
- The booking page shows the discount in its breakdown line; the price audit adds it back before comparing prices of the same hotel and room type, so a discounted price is not reported as a difference.

## Trip page: price column after the agent's commission (Nov 24)
- In the pilgrims table of every trip, a pilgrim booked through an agent shows the price **after the agent's fixed commission** (475 − 25 = 450) with «السعر 475 − عمولة الوكيل 25» under it; «متبقٍ» and the trip's «المتبقي على المعتمرين» are after the commission too (same rule as the accounts screen and the agent statement). Pilgrims without an agent are unchanged. The new «الخصم» column stays for the no-food discount only.

## Speed of the trip page (Nov 25)
- Measured on 720 pilgrims / 12 trips in production mode: the server answers every page in < 0.5 s; the lag was in the browser. The trip page built a hidden «تعديل التسكين» and «تعديل النقل» form for every pilgrim (7,181 elements, 1,399 controls for 60 pilgrims; ≈ 4.7 s of frozen main thread on a 4× slower CPU). The two forms are now built only while their popover is open (3,761 elements, 439 controls, ≈ 0.7 s). Tests that read the row text must not rely on text of those hidden forms.
- Not changed: the accounts «المعتمرين» tab and the pilgrims list render every row (up to 720 / 300); paging them is the next step if they feel slow.

## Bus role «طفل» (Dec 1)
- A fourth bus role next to متعهد / سايق / مساعد سايق, picked in «تعديل التسكين» (الدور في الباص). It is only a label (shown as a chip on the trip page and in brackets on the seat map): any number of children per bus, no seat or price rule, no change in the Hay'a manifest (the child stays a normal passenger there; his age group still comes from the date of birth). Additive migration (`TripRole` gets `CHILD`).

## Pilgrims' notes in the bus list and the flight list (Dec 1)
- The pilgrim's notes (the «ملاحظات» box = health notes) now appear as a last column «ملاحظات» in the bus list (كشف الباص, PDF and Excel) and the flight list, only when at least one pilgrim of that list has a note, and only for roles that may see health notes (`pilgrims.health`: admin, registration, supervisor). Not added to the hotel lists (they go to outside parties), the Hay'a manifest (official template) or the internal rooming sheet.

## More columns in the bus list Excel (Dec 1)
- The Excel of the bus list (كشف الباص) has, in this order: المقعد, الاسم بالعربي, Name (passport), اللقب بالإنكليزي (between the name and the passport number), رقم الجواز, ملاحظات (only when allowed and present), الطعام (مع/بدون), الفندق (the pilgrim's priced Makkah hotel), نوع التسكين (room type, or بدون سكن), رقم الهاتف, الجنس, الوكيل, تاريخ نفاذ الجواز, تاريخ الميلاد. The printed PDF of the bus list stays narrow (seat, names, passport, notes). The office room number is never in it.

## Adding a family member later (Dec 1)
- Trip page, «⋯» menu of a pilgrim → «إضافة فرد لعائلته»: opens the new-pilgrim form in that trip with the same agent / hotel / room type / food and «تابع لـ» already set to him (or to his family head when he is a member). A pilgrim who is in no group yet becomes the head of a new FAMILY group when the new member is saved (a pilgrim already in a companions group cannot be chosen this way). The family then shares one office room (same rule as before). Two pilgrims who are already on the trip are linked with the bulk bar («جمعهم كعائلة»).

## The same Excel columns for land and air trips (Dec 3)
- The extra columns (English surname between the name and the passport number, notes when allowed, food, hotel, housing type, phone, gender, agent, passport expiry, birth date) are one shared definition used by the bus list (land) and the flight list (air, «قائمة ركاب الطيران»). Order of the air list: #, Name as in passport, الاسم بالعربي, اللقب بالإنكليزي, رقم الجواز, وسيلة النقل, then the shared columns. The internal rooming Excel (office template) already serves both kinds. The printed PDFs stay narrow.

## «أقساط» check box (Dec 3)
- A check box «أقساط» next to the food / housing choices of a pilgrim in a trip (new pilgrim form, «إضافة معتمر» dialog on the trip page, «تعديل التسكين» of a row, and the bulk-free single edit). It is only a marker (`Booking.installments`, default false): it changes no price, rule or total. Shown as a gray chip «أقساط» under the price in the trip table and next to the title of the booking page. An unticked box still sends «0» (hidden field) so unticking works; other edits never reset it. It is per trip booking and is not carried over by «حفظ وإضافة جديد».
- Installment plans (Dec 3): when «أقساط» is ticked, a plan is chosen: **11 شهر** or **15 شهر** (`Booking.installmentMonths`, only those two values; 11 when nothing is chosen; cleared when the box is unticked; other edits keep it). The chip reads «أقساط · 11 شهر». Still only a marker: no price, schedule or total depends on it.

## Age group: بالغ / طفل / رضيع (Dec 4)
- Every trip booking has an age group (`Booking.ageGroup`: بالغ by default, طفل, رضيع), chosen in the «الفئة» list next to the food / housing choices (new pilgrim, add dialog, «تعديل التسكين»). It is independent of the bus role «طفل» and of the Hay'a age bands (those still come from the date of birth).
- Each trip may set two optional USD amounts (إعدادات الرحلة → «خصم الطفل» / «خصم الرضيع», `Trip.childDiscount` / `infantDiscount`; empty = none). The price of a child / infant = hotel price (+ تصريف) − that amount − the no-food discount when it applies (never below 0). A hand-typed price is not touched. The price follows when the group changes, on «إعادة حساب الأسعار» and, with the tick box, when the amounts are saved.
- The trip table shows the group as a chip next to the name and lists every discount with its reason in the «الخصم» column (e.g. $100 خصم: رضيع, $25 خصم: بدون طعام); the booking page shows them in its price line; the price audit adds all discounts back before comparing prices of the same hotel and room type.
- The age group (بالغ / طفل / رضيع) is also a column «الفئة» in the Excel of the bus list and the flight list, after «الجنس».

## Trip table: «ملاحظات» instead of «تنبيهات» (Dec 5)
- The last data column of the pilgrims table of a trip is now «ملاحظات»: the pilgrim's notes as written in the «ملاحظات» box of his form (shown only to roles that may see health notes; «—» when empty). The old «تنبيهات» column is gone; its warnings (passport about to expire, overlapping trip) are not lost: the same ⚠ chip with the same tooltip sits next to the pilgrim's name. The 📝 icon next to the name was dropped (the text is in the column); the «لديهم ملاحظات» filter stays.

## A lump-sum payment from an agent (Dec 5)
- «تسجيل دفعة» has two tabs: دفعة معتمر (as before) and **دفعة من وكيل** (`/accounts/pay?agent=`; also from the agent's pilgrims view in the accounts, the agent statement page). The agent pays the company an amount without naming a pilgrim; optional: limit it to one trip.
- The amount is **split automatically** over the agent's bookings that still owe, oldest trip first, each up to **price − the agent's fixed commission − received** (the same figure as the accounts screen and the agent statement), in one all-or-nothing transaction: every booking gets its own payment (source = agent, with that agent) and its own receipt, so every pilgrim's account stays correct. More than what he owes (after commission) is refused with the amount left; a dinar payment needs the rate and is converted per booking. The note starts with «دفعة وكيل <name>». No new table: it uses the existing payments, so nothing else had to change.

## Family payment: a receipt per person (Dec 5)
- Paying the whole family's account already records one payment (and one receipt number) per member, up to what each owes, head first. The family page now shows it: a «الوصولات» column lists every member's own receipts (each a link to his PDF receipt), and the confirmation says how many members were paid. Nothing is merged into one receipt; each pilgrim's own account shows only his part.
- Batches (Dec 5): the payments recorded together by one whole-family payment or one lump sum from an agent share a `batchId` and a `batchLabel` («حساب أسرة <head>» / «دفعة وكيل <name>»; new nullable columns, nothing else changed). Each receipt still belongs to ONE pilgrim and shows his own amount, but now also «ضمن دفعة جماعية» (the label) and «إجمالي الدفعة الجماعية» (sum and number of receipts). `/api/payments/batch/<id>/receipts` prints every receipt of a batch in one PDF, one page each; the link appears right after the payment, in the agent form, and in a «دفعات الأسرة» list on the family page. Payments recorded for one pilgrim alone have no batch.

## «الوكيل» filter in the trip table (Dec 4)
- Above the pilgrims table of a trip, next to the search: a list «الوكيل: الكل (N)» with the trip's agents, each with the number of its pilgrims in this trip («بدون وكيل (n)» when some have none). Choosing one narrows the table (address parameter `agent`, combined with the search and the notes filter); the counts are the trip's totals and add up to N. The list is hidden when no pilgrim of the trip has an agent. The trip search box no longer rewrites the address when nothing was typed.

## Pilgrims of different agents in one room (Dec 4)
- A room may hold pilgrims of several agents. The warning «الغرفة لا تناسب …» no longer looks at the agent (it still warns for gender, room type and hotel). Where the room's label has an agent's letter, it is only a label; nobody is moved because of it.
- Every pilgrim of an agent is written «الاسم / الوكيل» (e.g. محمد احمد / حج سهيل) on the rooming board (cards and table), in the internal rooming PDF and in the office-template Excel; a pilgrim without an agent shows his name alone.

## Sequence numbers (Dec 5)
- A «#» column to the right of the name: in the pilgrims table of a trip (1, 2, 3… over the rows shown, so a filter renumbers) and in the pilgrims list (numbered again from 1 inside each trip section). It is only a row counter for reading and counting; it is not stored and has nothing to do with the Hay'a «التسلسل».

## Child / infant PRICE, installments = zero, «لا يستحق التصريف», moving between families (Dec 6)
- **Child / infant price** (replaces the Dec 4 discounts): إعدادات الرحلة → «سعر الطفل» / «سعر الرضيع» (`Trip.childPrice` / `infantPrice`, USD, optional). A child / infant of a trip that has the price pays THAT price instead of the hotel's room price (any room type, also «بدون سكن»); تصريف المعتمر is still added and the «بدون طعام» discount is still taken off. A trip without the price: the room price as before. `0` is allowed (a free infant). The old `childDiscount` / `infantDiscount` columns stay in the database unused (nothing is dropped): their old values are NOT converted, so staff enter the new prices and press «إعادة احتساب الأسعار».
- **Installments (أقساط) = account of zero**: ticking «أقساط» makes the booking's price 0 (تصريف and discounts too), so nothing is due and no commission is taken (commission = min(fixed, price) = 0). Unticking brings the table price back. It is refused when money was already received on the booking (record a refund first) so nobody is silently overpaid. A hand-typed price (`priceManual`) is never recomputed. Installment accounts and child / infant-priced bookings are left out of the «same hotel & room type, different prices» audit.
- **«لا يستحق التصريف»** (`Booking.sarfNotEntitled`): a third choice in the تصريف list of air trips, offered only for a pilgrim under 18 on the trip's departure date (or today when no date) — the server refuses it for anyone older. It adds nothing to the price (like تصريف الشركة) and the تصريف list (PDF / Excel) prints «لا يستحق التصريف».
- **Moving a pilgrim between families**: «تعديل التسكين» has an «الأسرة» list: «انقله إلى أسرة <رب الأسرة>» or «إخراجه من أسرته». Only the FAMILY link moves (عصبة links stay). A family head who still has members cannot be moved (make another member the head first); a family left without members is deleted. The family's office room is re-gathered after the move like after any accommodation change.

## Room name in the Excel template (Dec 7)
- The room's own name moved from the green box under the room to the cell above it, after the hotel: «اعمار المنار — سهيل» (just the name when the room has no hotel, just the hotel when it has no name). The green box stays empty.

## No agent symbols on office rooms (Dec 7)
- Office rooms are plain numbers 1, 2, 3… (no more «s1» / «a2»): new rooms never get an agent code (`codeFor` always returns null), and a typed room number is digits only. The numbering is one sequence per trip.
- Migration `20261207100000_room_codes_to_numbers` renumbers the existing rooms of every trip: coded rooms first (by code, then number), then the old plain ones, so no number repeats; nothing is deleted. After it, the old labels (s1…) no longer exist — staff who remember «s2» find it as a new number. The agent's own «رمز الغرفة» setting stays in the database but is not used for rooms. The rule «one agent per room on air trips» is unchanged (only the letter is gone).

## Excel template: the room-type list (Dec 8)
- The template's type list (cells T1:T7: سنكل، ثنائي، ثلاثي، رباعي، خماسي، سداسي، سباعي) feeds the type drop-down and every «عدد الغرف …» COUNTIF. Its third cell (ثلاثي) was empty, so «عدد الغرف الثلاثية» always showed 0 in Excel / Numbers and the drop-down had no «ثلاثي». The export now writes all seven names.

## Editing a note from the trip table (Dec 8)
- The «ملاحظات» column of the trip table has a small button («＋ ملاحظة» / «✎ تعديل») that opens a box to add, change or clear the pilgrim's note (his `healthNotes`) without opening the pilgrim. It shows only to roles that may see notes (`pilgrims.health`) AND edit pilgrims (`pilgrims.write`), and not on an archived trip; the server checks both again. Every change is written to the audit log.

## الرجوع إلى الرحلة بعد حفظ المعتمر
- عند فتح معتمر من جدول الرحلة يُمرَّر `returnTo` (مسار الرحلة مع البحث/الفلاتر)، فيعود الحفظ إلى نفس الرحلة بدل قائمة المعتمرين العامة. الصفحات الأخرى (البحث العام، صفحة الحجز) بلا تغيير.

## Excel الرحلة كاملة (كل الباصات بصفحة واحدة)
- في المطبوعات زر «Excel — كل الرحلة» (`manifest?bus=all&format=xlsx`): ورقة واحدة بعمود «الباص»، مرتبة حسب رقم الباص ثم المقعد، ومن بلا مقعد باص يأتي آخراً بعنوان «بدون باص». كشف كل باص منفرداً (PDF وExcel) يبقى كما هو.

## السرعة (قياس على بيانات بحجم الإنتاج: 6000 معتمر، 7300 حجز، 14600 دفعة)
- تبويب «المعتمرين» في الحسابات كان يرسل صفحة 10.7MB (كل الحجوزات) وزمنها 3.6 ث؛ صار 100 حجز بالصفحة (ترقيم) بحجم 180KB وزمن 0.7 ث. الأرقام والمجاميع لم تتغير (المجاميع محسوبة على كل الحجوزات).
- الحسابات والرئيسية تجلب الأعمدة المطلوبة فقط (بدل صف المعتمر والدفعة كاملين) والرحلات مرة واحدة: الرئيسية 1.5 → 0.55 ث، الحسابات 1.7 → 0.67 ث.

## فنادق مستثناة من خصم الطعام
- في إعدادات الرحلة (قسم «الطعام والتصريف وعمولة الوكيل») يختار الموظف من فنادق الرحلة ما يُستثنى من «خصم من لا يأخذ طعاماً». معتمر «بدون طعام» في فندق مستثنى يُسعَّر بلا خصم؛ وفي بقية الفنادق يبقى الخصم.
- العمود `TripHotel.noFoodExempt` (إضافة فقط، الافتراضي false = كالسابق). كل حساب سعر يمرّ بـ `tripFor(trip, tripHotel)`؛ فيشمل التسكين وإعادة الحساب ومعاينة السعر وعمود «الخصم» وصفحة الحجز وفحص الأسعار.
- تغيير الاستثناء لا يغيّر أسعار المعتمرين الحاليين إلا إذا فُعّل «تطبيق على المعتمرين الحاليين» عند الحفظ (كباقي حقول التسعير). التغيير يُسجَّل في السجل.

## «أحدد فندق مكة يدوياً» (بلا فندق افتراضي)
- سبب ظهور فندق «افتراضي» عند التسكين: (1) إذا كان للرحلة فندق مسعّر واحد فقط، حقل الفندق يُحدَّد مسبقاً عند إضافة معتمر، والخادم يعيّنه تلقائياً لأي حجز بلا فندق عند أي حفظ أو إعادة حساب؛ (2) الرحلات المنسوخة أو من القوالب تحمل فندق مكة الافتراضي القديم (`Trip.makkahHotelId`) فيُحدَّد مسبقاً في نموذج المعتمر.
- العمود `Trip.pickHotelManually` (إضافة فقط، الافتراضي false = السلوك السابق). عند تفعيله من إعدادات الرحلة: لا يُحدَّد أي فندق مسبقاً، ولا يُعيَّن تلقائياً (لا عند الحفظ ولا عند «تطبيق على المعتمرين الحاليين»)، وحجز بلا فندق يُرفض بـ«اختر فندق مكة» حتى يختاره الموظف.

## السرعة: إلغاء الجلب المسبق للروابط
- السبب: Next.js يجلب مسبقاً كل رابط يظهر على الشاشة. جدول رحلة فيه 200 معتمر كان يرسل حوالي 400 طلب عند التمرير، وكلها على عملية Node واحدة يشترك بها كل الموظفين، فتنتظر نقراتهم الحقيقية.
- كل الروابط تمرّ الآن بـ `src/components/Link.tsx` (prefetch={false}). لا تستورد `next/link` مباشرة (اختبار `links.test.ts` يمنع ذلك).
- بيانات محرر التسكين المشتركة (الأسعار، الفنادق، أرباب الأسر) كانت تُرسل مع كل معتمر؛ صارت تُرسل مرة واحدة للصفحة عبر `AccommodationShared`.
- شريط تحميل أعلى الصفحة (`NavProgress`) يظهر فور النقر، والنقر المكرر على نفس الرابط أثناء التحميل يُتجاهل.
- الجلسة تُقرأ مرة واحدة لكل طلب (`cache`).

## خصم لمعتمر واحد وخصم لعائلة كاملة
- خصم المعتمر (`Booking.discount` + السبب) وخصم العائلة (`FamilyGroup.discount` هو المجموع، وحصة كل فرد في `Booking.familyDiscount`) مبالغ بالدولار تُجمع مع خصم «بدون طعام». `priceAmount` هو السعر النهائي بعد كل الخصومات، لذلك تتبعها الحسابات وكشف الوكيل والوصولات دون تغيير. يسري الخصم على السعر المكتوب يدوياً أيضاً.
- خصم العائلة يُقسَّم بالتساوي (بالسنت) ولا يُنزل أحداً تحت ما دفعه؛ الفائض ينتقل لباقي الأفراد. `syncFamilyDiscounts` تعيد التقسيم بعد كل ما يغيّر أفراد العائلة أو أسعارهم.
- من يخرج من العائلة أو تُفك عائلته يعود لسعره بلا حصته، ويبقى مجموع خصم العائلة على الباقين. من يُنقل إلى رحلة أخرى يحتفظ بسعره: حصته تصبح خصماً خاصاً به وتُطرح من مجموع العائلة.
- لا خصم على: حجز بلا سعر، حساب أقساط (صفر)، رحلة مؤرشفة، ولا أكثر من السعر ناقص المدفوع.
- الصلاحية: `prices.write` (المدير والمحاسب)، نفس صلاحية تعديل السعر. كل تغيير يُسجَّل.

## المبلغ المضاف لمن لا يستحق التصريف
- خانة اختيارية في إعدادات الرحلة الجوية (`Trip.noSarfAmount`، بالدولار). يُضاف المبلغ إلى سعر من اختير له «لا يستحق التصريف» فقط، بدل مبلغ «تصريف المعتمر»، ويُحفظ في `Booking.sarfAmount`. فارغة = لا يُضاف شيء (كما كان).
- يُضاف أيضاً إلى سعر الطفل/الرضيع، ولا يُضاف لحساب الأقساط (صفر) ولا للسعر المكتوب يدوياً.
- أسعار المعتمرين الحاليين لا تتغير إلا بخيار «تطبيق على المعتمرين الحاليين» أو عند تعديل تسكينهم.

## عدد المقاعد لكل باص حسب الرحلة
- `Trip.seatsPerBus` اختياري (فارغ = 48، أو مثل آخر باص في الرحلة كما كان). يُستخدم للباص الأول ولكل باص يُفتح تلقائياً أو يُضاف بلا عدد. الرحلة المنشأة من قالب تأخذ عدد القالب.
- عند تغييره يمكن تطبيقه على الباصات الحالية؛ الباص المسمّى (الخاص) يبقى على عدده. من كان مقعده أعلى من العدد الجديد ينتقل إلى مقعد فارغ في نفس الباص.
- إذا كان ركاب باص أكثر من العدد الجديد لا يتغير شيء ويظهر كم معتمراً يجب نقله: الموظف يختار من ينتقل حتى لا تتفرق العوائل.

## سعر الطعام لكل فندق
- `TripHotel.foodPrice` اختياري في جدول أسعار فنادق الرحلة. يُضاف إلى سعر كل معتمر «مع طعام» في ذلك الفندق (اختيار المستخدم: إضافة لا خصم)، وأسعار الغرف فيه تكون بدون طعام.
- الفندق الذي له سعر طعام لا يُطبَّق عليه «خصم من لا يأخذ طعاماً» حتى لا يُحسب الطعام مرتين. باقي الفنادق تبقى على خصم الرحلة.
- يُضاف أيضاً إلى سعر الطفل/الرضيع و«بدون سكن» إذا كان «مع طعام»؛ لا يُضاف للأقساط ولا للسعر المكتوب يدوياً. الأسعار الحالية تتغير فقط بخيار «تطبيق الأسعار على المعتمرين الحاليين» أو عند تعديل تسكين المعتمر.

## تحويل الرحلة بين بر وجو
- نوع الرحلة يتغيّر من «تعديل الرحلة» (كان ثابتاً بعد الإنشاء)، بصلاحية `trips.write`، ويُسجَّل، ولا يُسمح به للمؤرشفة.
- من ليس له اختيار نقل خاص يتبع الرحلة: إلى بر = مقعد باص تلقائي (العوائل متتابعة، وتُفتح باصات حسب الحاجة)، إلى جو = تُفرغ مقاعدهم وتبقى الباصات. من في سيارة أو اختير له الوسيلة الأخرى يبقى عليها.
- التصريف للرحلات الجوية فقط: يخرج مبلغه من السعر عند التحويل إلى بر ويرجع عند الإرجاع إلى جو (اختيار المعتمر ومبالغ الرحلة محفوظة). لا يُنزل السعر تحت المدفوع ولا يتغيّر السعر اليدوي؛ يظهر عدد من لم يتغيّر سعرهم.
- أسعار الفنادق والغرف والدفعات لا تتغير.
