# Implementation plan

This is the working plan. Requirements say what the product must do. Decisions say what was chosen and rejected. This file says what is already true in the repository and what happens next.

Update this file in the same change as any review that changes behavior. Also update [REQUIREMENTS.md](REQUIREMENTS.md) and [architecture/DECISIONS.md](architecture/DECISIONS.md). The review screen at `mockup/quantivo-mobile.html` follows those documents. It is not a second source of truth.

**As of 23 October 2026.**

## Where things stand

| Item | State |
| --- | --- |
| Requirements, architecture, and decisions ADR-001 through ADR-023 | Written |
| Implementation phases | Phase 1 through Phase 5, numbered the same as M1 through M5 |
| API under `backend/` | Phase 1 schema is migrated. The automated tests pass |
| Expo app | `mobile/`. Development sign-in, Mani's sample list, and signal detail. Pilot HTTPS API at `qmo-api.dibyenduchandra.com`. EAS preview APK + OTA updates configured in `mobile/eas.json` |
| Review screen | `mockup/quantivo-mobile.html`. Phone and desktop, sample data, nothing persisted |
| Current phase | Phase 1 is in the repo. Channel feed settings and the Equity parser are in the repo. Phases 2 through 5 are otherwise not started |

## Checklist

Done means the behavior is in the API or the app and covered by the Phase 1 tests. Next means it is specified and not started.

### Phase 1 — Foundation

- [x] Local Postgres, migration, and seed of Mani's scanner, the Equity channel, and sample calls
- [x] Development sign-in. The one-time code is returned only in development and test. When the phone cannot reach the API, Reconnecting and unreachable banners offer a Sign in link that clears the saved session and opens the OTP form without restarting the app
- [x] Phone session: single-flight access renewal, renew before expiry and on foreground; reopen restores from the saved refresh token without OTP (REQ-ID-03, ADR-045)
- [x] Optional fingerprint / Face ID unlock on this device after OTP; Settings toggle; Unlock gate on cold open only (not when switching apps) (REQ-ID-08, ADR-046)
- [x] Post-buy sell: MIS buy → MIS limit sell; CNC buy → Kite GTT create form for that stock (OCO optional when stop); place bridge intents (REQ-OR-11, ADR-047)
- [x] Sample feed, signal list, and signal detail. The sample does not call Telegram
- [x] Each call stores segment, source channel, and the horizon words as published
- [x] Quantity from maximum loss. Capital and risk-reward do not change the share count. The ticket starts from that quantity on every scanner. While the call is executable, another whole-lot quantity can be confirmed. A call that is not executable shows that quantity and does not take another. The field shows the rupee risk and the rupee reward for that quantity. A connected Zerodha session keeps the quantity only when the available margin covers it
- [x] Zerodha sign-in, then one saved intent for a call. No broker order is written. The call shows that Zerodha session
- [x] Account opens Broker. Zerodha is the only broker that can be signed in. The Kite app key and secret are saved once on Admin. Sign in opens Zerodha in the same window, and that window returns to Broker. A second window is not opened, and the callback address is not left on screen. The access token stays in the server secret directory until 6:00 AM IST. This build does not send an order
- [x] Automated tests for that path
- [x] Start, stop, and restart scripts. A busy port is left alone
- [ ] Confirm on the phone: open one call, tap Buy, and save the intent. The screens and the API tests are in place

### Phase 2 — Scanner experience

- [ ] Editable risk profile at first login and on Account, saved in `risk_profiles`
- [x] Home row: All, then each source channel. All is the registered calls together. No horizon tab row
- [x] Actionable and All are one short bar. The Actionable side shows how many calls are on that list. The closed-call count sits in the All side. A call that has touched the first target or the stop leaves Actionable, including a last price already through either level. A failed price read keeps that call off Actionable. The symbol is shown in full on one line on every scanner, at the same size. Home hides BUY beside the symbol so the ticker can use that space; a SELL still shows. An NSE cash ticker is at most 10 characters; that shared size keeps a 10-character ticker on one line. A mark that does not fit that line wraps under them. The row shows Trg, SL, and targets (final target labeled Last). T1 is shown when another target follows it. T2 is shown only when a price sits between the first and the last. A call with one target shows that price as Last. The row shows RR for the final target. A missing stop or first target leaves that figure off. An NSE cash name can show Large cap, Mid cap, Small cap, Micro cap, or Penny from the Nifty index lists and a last price under ₹10. On Q Scanner / PDL rows the Large cap · Intraday · Equity context line is hidden (code kept); age and Sweep stay; LTP and from-entry share one line; Trg · SL · Last share the next.
- [x] A bottom bar opens Home, Watchlist, Scanners, Orders, and Account, each an icon with its name under it. Watchlist lists pinned stocks and stocks with an order saved today, across scanners. A pin on a call row adds or removes that stock. A saved order is not a broker fill. Account lists Profile, Risk, Broker, Settings, Sign out, and Admin for an operator. Broker offers Zerodha, the only broker this build can sign in. Each opens its own page, and Back returns to Account. A call, a chart, and a ticket hide the bottom bar and show a back arrow. Orders lists that trader's saved intents
- [x] Settings Appearance: System, Light, or Dark on this device (REQ-SG-15, ADR-043)
- [x] Actionable Home groups Today then Earlier by IST post day on every scanner (REQ-SG-16, ADR-044)
- [x] Home keeps listed rows stable while prices refresh; newest calls go to the top of the list; the stock on screen stays in place, including the first row; API tie-break is stable (REQ-SG-17, ADR-048)
- [x] Home and Watchlist hide BUY beside the symbol so the ticker can show in full; every list symbol uses the same size; a SELL still shows (REQ-SG-07, ADR-049)
- [x] Mani's Waiting to Entry is spoken; every list notification vibrates even when voice is muted; Settings holds a vibration switch (REQ-SG-14, ADR-050)
- [x] An operator manages scanners on Admin, one card each. Add a scanner asks for the provider name, the scanner name, and the description. The card edits those same fields, deletes the scanner, and adds, renames, and deletes its channels. Manage on the Scanners card opens Admin. Channels are added under that scanner. Home opens the scanner that was chosen
- [x] Home switches held scanners in one tap. The channel row is the open scanner's channels
- [x] Each call's mark is generated from the name match, the expiry clock, the horizon clocks, the entry window, and Fyers one-minute bars for an NSE cash call. Same-day Intraday and BTST go stale at 30 minutes. Short term and long term go stale at 30 days until an admin changes those clocks. Intraday to 7 days expires 7 days after the post. The chip shows Entry, Caution, Not valid, a trail, Final, or Stop with the minute that produced it. Caution, a trail, Not valid, Final, and Stop are not an entry. A stored status word is not shown. Without the Fyers app the clock mark stays and no time is invented
- [x] An NSE cash call shows LTP during the cash session and Last LTP outside it, including when the price is not in yet. The price is green when it is above the previous close and red when it is below, with that percent beside it. A price without the change stays in the body ink. The open list reads the server's Fyers data socket price with the stored calls. A symbol with no recent tick uses one quote call, reused for up to a minute. A socket price is kept only when a quote for that symbol is already in this process and the tick is within 25 percent of that quote. Any other tick is ignored. A chart icon on the list and on the call opens the session candles at 1 minute and 5 minutes. The back arrow returns to the screen that opened the chart. The horizontal axis shows the bar time in IST. The price scale is on the right and the chart opens on the latest candle. Dragging the chart moves through the session. Dragging the price scale changes the candle height. Dragging the time scale, or the wheel, fits more candles in the view. The crosshair shows that bar's time and price. The list asks Fyers only for actionable calls. The price is not the trigger and it does not change quantity.
- [x] Fyers API Connect Buy on the scanner list (Option 2): Admin saves a public Buy App ID (`FYERS_BUY_APP_ID`, separate from quote login) and execution mode (`connect` default; `api` reserved). Eligible BUY equity rows show a vertical Buy chip; Place opens in an in-app WebView. After Buy, MIS → MIS limit sell; CNC → Kite GTT create form for that stock (OCO optional when stop). Quantivo does not place; LIVE_TRADING stays off. Algo Trading App activation is for a later server place path.
- [x] Zerodha Kite Publisher Buy posts `redirect_url` only when `KITE_REDIRECT_URI` is saved and its host matches this API (then Finish lands on `/api/v1/execution/kite-basket-done`). A mismatched domain makes Zerodha reject the basket with InputException — leave redirect unset until the Kite app Redirect URL is on `qmo-api…`.
- [x] Registration per channel. An unregistered channel says so and shows no calls
- [ ] Horizon text on each call. "Intraday" and "Intraday to 7 days" stay different strings
- [ ] Provider prices labeled apart from the Quantivo quantity

### Phase 3 — Simulated trading

- [x] One stored intent before any broker call. A repeated tap does not create a second intent. The ticket is filled from the call, the product starts from the channel preference when set, otherwise the call's product hint, otherwise MIS, and prices can be edited. Zerodha is not called. Orders lists those saved intents and their status. An operator can delete a proposed intent that was not sent, from Admin or from Orders, after asking first. The call stays
- [x] Scanners channel row shows Preferences for the trader (default MIS/CNC or use call hint). Manage stays operator-only and opens Admin
- [ ] Simulated fill and protection. A stop or target is active only after the broker says so
- [ ] Positions show what the simulated broker reported

### Pulled forward — Mani's Equity feed

- [x] Equity parser writes the existing signal shape. Horizon words stay as published. A buy posted without its stop or target is completed from the immediate next Telegram message when that message follows within 10 minutes and does not start another call. A stop or a target on the wrong side of the buy moves by a power of ten when the current price, or the buy, shows a missing zero or a slipped decimal. The worker resolves a posted name against a cached NSE cash list and stores that symbol. An unresolved or ambiguous name is stored and is not executable
- [x] One feed row per source channel. Kinds are `none`, `telegram`, and `http_api`, each with its own options
- [x] Operator API to read and update those settings. A trader receives 403. The change is audited
- [x] `python -m app.feeds.worker` reads the channel history once, then checks for new posts about every 5 seconds on a weekday from 09:15 to 15:30 IST, and about once a minute outside that window. Home reads those stored calls again every 5 seconds while it is open. The last traded price comes from one Fyers data socket. A symbol with no recent tick reuses a quote for up to a minute. Quotes and one-minute History share the Fyers Prime budget of 10 a second, 500 a minute, and 500,000 a day. Finished one-minute bars are saved, a day already saved is not read again, and the minute still forming is filled from the data socket. A socket price is kept only when a quote for that symbol is already in this process and the tick is within 25 percent of that quote. A finished mark is not read again. A post with a buy is stored while a missing stop or target says Waiting. The next message, or a reply to that call, fills those levels. Sample calls leave the list when the feed kind is Telegram. The worker starts with this project's services only after this machine has its own login
- [x] The home list does not repeat the provider or the feed name under the scanner title. A missing Telegram login says Telegram is not signed in. A scanner with no feed yet says sample calls until Telegram is configured. Q Scanner does not say that Telegram is waiting
- [x] A light on the top bar shows whether prices are coming from Fyers. Live, Last, Slow, and Off are a dot and a word. Tapping the light lists Prices, Zerodha, and Calls. A line under the bar names an adapter only when that adapter is not live. The phone asks every 5 seconds while it is open and stops asking in the background. Q Scanner reads the current Nifty 200. PDL Nifty-200 coverage catch-up and warmer rate-limit pauses stay on the Q Scanner list only — they do not amber the Calls light or appear on Mani's Telegram tab. Shared FYERS TOTP/session failures may still amber Calls
- [x] HTTP reader for a PDL Sweep body. The worker GETs the saved URL on its poll interval and stores today's rows and the history list. A former desk ticker such as ZOMATO is stored as the current NSE listing (ETERNAL) on first ingest so LTP and Buy work without waiting for rematch. If that historical call is already stored and the desk later posts ETERNAL for the same trade date and signal time, the historical call is kept and a second call is not added. An unused ETERNAL copy already stored for that same call is removed. A row from an earlier trade date shows on All. The horizon is Intraday unless the row sends one. That Intraday call stays on Actionable through its IST trade date, then it is on All. When the row sends the 1.5R price, that price is T1 and the 1.75R board price is Last. A row without the 1.5R price keeps the board price as its only target. A 1.75R board target-hit time shows Final. A 1.5R early hit shows T1 done (same closed mark, different label so it is not confused with Final). With no target-hit time the pill is Open on that date and Expired after it. When the row sends stars, the list shows that 1 to 5 mark and the 7-day rate. The sweep time, the percent from entry, the target gain, and a 1.5R hit are shown when that feed sends them. When a last price is on the row, the percent from entry is that price against the trigger. The feed's saved percent is used only when the last price is not in. The percent beside the last traded price stays the move from the previous close. Another HTTP body is saved and skipped
- [x] Admin configuration on the signed-in phone, shown when the account has the admin role. It saves each channel's feed and shows the shared worker login as present or missing. It saves a Fyers app id, app secret, PIN, client id, and TOTP key once. The server signs in after 6:30 AM IST. A browser sign-in remains when the TOTP key is not saved; on the phone that opens the system browser / Custom Tabs (not RN WebView), then Admin waits until Fyers is connected. Those secrets are not stored in a table and are not shown again. A Telegram channel name is resolved to the id of a joined chat. Stopping a feed and deleting a channel each ask first. Delete removes the channel and its stored calls, and refuses when an order record points at one of those calls. The broader Next.js portal is still later
- [ ] F&O and commodity parsers. Those channels cannot use `equity_calls`

### Phase 4 — Administration

- [ ] Operator sign-in on the admin portal. Today an operator is a signed-in user with the admin role, granted by `python -m app.grant_admin`
- [ ] Manage users, providers, entitlements, and reports
- [ ] Signal results and the trader's fills reported separately
- [ ] Operators cannot read broker secrets

### Phase 5 — Production readiness

- [x] One worker polls Mani's Telegram channels into the same scanner. The command and the Equity parser are in the repo. Vultr `quantivo-mobile-feed` has its own Telethon login (`TELEGRAM_*` + `/opt/quantivo-mobile/var/telegram_user.session`); Mani Equity feed kind is `telegram` for Equity Premium SEBI Reg. Operator login helpers are in `deploy/vultr/telegram-login.sh` (and OTP send/complete scripts)
- [ ] One real broker behind the live-trading gate
- [ ] Push notifications for new calls, fills, protection, and connection expiry
- [x] Broker egress probe in `broker-gateway/`. It reports the outbound address and refuses an order. It has no database. The local API asks it over SSH for Zerodha's equity margin, and Account shows that amount. The probe does not store the access token. Live trading stays off
- [x] The ticket starts on Market, with Limit available. A market order records 1 percent protection and a lookup tag. One in-flight intent is allowed per trader and call. Zerodha is not sent the order
- [x] The probe accepts place, lookup, modify, and cancel. A well-formed request is refused. Zerodha is not called. Live trading stays off
- [x] After a confirmation is stored, the API asks the probe to look up the tag before any place. A refusal or an unknown reply does not place and does not create a broker order. The saved order stays proposed
- [x] Orders shows the probe result. A refusal stays proposed and says Zerodha was not sent. A Zerodha order id is shown as not a fill. The stop and targets stay inactive
- [x] Fills and the stop are written only from what Zerodha reports. A trade id, quantity, and price become the fill. A complete order with no trades stays unfilled. A stop is active only when Zerodha reports one stop for the filled quantity. The API does not place that stop
- [x] Vultr Wave 2 on `139.84.177.175` beside Wave 1 PDL. Mobile API on `127.0.0.1:8080` (SSH forward until TLS and real OTP), feed worker, DB `quantivo_mobile`, gateway on localhost HTTP. Prefer resizing toward ~8 GB when load grows. Live trading stays off. See `deploy/vultr/`

## Review decisions now in the docs

These were checked on the review screen and then written into the requirements and decisions.

| Topic | Rule | Where |
| --- | --- | --- |
| Quantity | Maximum loss divided by the distance from trigger to stop, then lot size and caps. Account can switch that to a fixed rupee amount divided by the trigger. Capital set aside is not the numerator | ADR-009, ADR-036, REQ-RK-02 |
| Risk-reward | Shown from the trigger. The home row shows T1 RR for the first target. Does not change quantity | ADR-020, REQ-SG-09 |
| Size | Large cap, mid cap, and small cap follow the Nifty 100, Midcap 150, and Smallcap 250. A smaller matched cash name is Micro cap, or Penny when the last price is under ₹10. The running API reads those NSE files again when the saved copy is older than one day, and keeps the last list if the download fails | ADR-035, REQ-SG-07 |
| One lot too large | Quantity is none, and the screen says why. F&O and commodity use the contract lot | ADR-021, REQ-RK-07 |
| Segments | All, then Equity, F&O, or Commodity. A filter, not a subscription | ADR-021, REQ-SG-08 |
| Source channels | Registration is per source channel. All shows registered calls and names the channels left out. An unregistered channel says so and shows no calls. An operator adds and renames a channel from Admin configuration | ADR-022, ADR-025, REQ-SC-07, REQ-SC-08, REQ-SC-10 |
| Horizon words | Stored as published. Aliases apply only inside that channel. "Intraday" is not silently the same as "Intraday to 7 days" | ADR-022, REQ-SG-10 |
| Spoken call | While the list is open, a new actionable call is spoken on this phone and in the browser preview. On Mani's Channel, a call that was Waiting is spoken again when it becomes Entry. A call already seen is not spoken again when it returns as a new call. Each of those list notifications also vibrates, including when the voice is muted, unless vibration is off. A speaker icon on the top bar silences every scanner. A smaller speaker beside a scanner name silences that scanner. Settings holds both switches, the vibration switch, names the voice, and plays a sample and a sample vibration | ADR-037, ADR-050, REQ-SG-14 |
| Appearance | Settings offers System, Light, or Dark. The choice is stored on the device. Dark uses low-light surfaces with the same brand green | REQ-SG-15 |
| Biometric unlock | Settings can require fingerprint or Face ID on cold open only; switching apps does not re-lock; OTP remains first sign-in | REQ-ID-08, ADR-046 |
| Post-buy sell | MIS buy → MIS limit sell; CNC buy → Kite GTT create form for that stock (OCO when stop); no CNC day sell as GTT | REQ-OR-11, ADR-047 |
| Former desk tickers | PDL/Q Scanner stores the current NSE listing (ZOMATO→ETERNAL) on first ingest so LTP and Buy work. A later post of the current listing keeps the historical call, does not add a second row, and removes an unused current-listing copy already stored for that call | REQ-SC-09, ADR-033 |
| Actionable day groups | Actionable lists Today then Earlier by IST `published_at` day on every scanner; All stays flat | REQ-SG-16, ADR-044 |
| Stable Home order | While Home stays on one scanner/channel/view, listed rows keep relative order; newest calls insert at the top of the list; the stock on screen stays in place, including the first row; API ties break by symbol then id | REQ-SG-17, ADR-048 |
| List BUY label | Every scanner list hides BUY beside the symbol; NSE cash tickers are at most 10 characters; every list symbol uses the same size and stays on one line | REQ-SG-07, ADR-049 |

## Phases

Phase numbers match the milestone numbers in the requirements. Finish a phase before starting the next one.

### Phase 1 — Foundation

The current phase. A developer can run the API locally and walk the signal path. The acceptance list in the requirements governs this phase.

- Local Postgres, migrations, and a seed of Mani's scanner and its sample signals.
- Development sign-in. The one-time code is returned only in development and test.
- One Mani's sample feed, a signal list, and signal detail. The sample does not call Telegram.
- Each signal stores its segment, source channel, and the horizon words as published. The sample uses one channel. Do not copy the Equity parser's global "intraday" rule into the platform.
- Quantity from maximum loss. Capital and risk-reward do not change the share count.
- A Zerodha sign-in, then one saved intent. No broker order is written. Live trading stays off.
- Automated tests for that path, and the Expo screens needed to sign in, list signals, and open one.

### Phase 2 — Scanner experience

The home screen matches the review screen.

- The risk profile is editable at first login and on Account, and the values are saved.
- One scanner feed titled Mani's Channel. The only category row is All registered, Equity, F&O, and Commodity.
- Registration is per channel. An unregistered channel says so and shows no calls. The filter does not grant access.
- Horizon text stays on each call. There is no horizon tab row. "Intraday" and "Intraday to 7 days" stay different strings.
- Provider prices stay labeled apart from the Quantivo quantity.

### Phase 3 — Simulated trading

- The server rechecks the signal, the product, and the quantity, then stores one intent before any broker call.
- A repeated confirmation does not create a second intent.
- The simulated broker can fill and place protection. A stop or target is active only after that broker says so.
- Positions show what the simulated broker reported. Nothing is sent to a real broker.

### Phase 4 — Administration

- A separate admin sign-in for operators.
- Operators manage users, providers, entitlements, and reports.
- Signal results and the user's own fills are reported separately.
- Operators cannot read broker secrets.

### Phase 5 — Production readiness

- One worker polls Mani's Telegram channels and writes into the same scanner. `python -m app.feeds.worker` is that worker. On Vultr Wave 2 it holds its own Telethon login and Mani Equity is configured as `telegram` for Equity Premium SEBI Reg.
- One real broker, after its adapter is tested and the live-trading gate is explicitly opened.
- Push notifications for new calls, fills, protection, and connection expiry.
- The first production host is the Vultr pilot in Delhi NCR. Live trading stays off until the broker path and the regulatory checks for that path are done.

## Not in Phase 1

- Saving the review screen's typed risk numbers. The screen keeps them in memory only. Saving the profile is Phase 2.
- A second risk profile per segment.
- Registering the F&O and commodity channels. Channel registration is Phase 2. The Equity feed can be set to Telegram. The worker polls only after this machine has its own login.
- Orders that leave the machine. Simulated fills are Phase 3. A real broker order is Phase 5.
