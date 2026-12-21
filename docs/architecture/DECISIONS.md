# Architecture decisions

Decisions below are accepted unless a status says otherwise. They constrain the rest of the build. A later change needs a new decision, not a quiet exception in a feature branch.

## ADR-001 — Modular monolith

**Status:** Accepted

**Context.** The product needs several domains: identity, scanners, entitlements, risk, orders, and brokers. It does not yet have the traffic, the team size, or the release independence that would justify separate services.

**Decision.** One API process owns the domain modules and one PostgreSQL database. Modules are packages with explicit calls. A worker may be added later as another process on the same database. It is not a new bounded context with its own store.

**Consequences.** Cross-module changes are transactions, which is what order validation needs. The process must stay disciplined so scanner and broker code do not spread into the core. Operational scale is a later problem.

**Rejected.** Microservices per module. Separate databases per module. A shared "utils" layer that every feature imports for business rules.

## ADR-002 — Technology stack

**Status:** Accepted

**Context.** The repository was empty. The product needs a mobile client, a typed API, and a relational store. The machine already has Python 3.13, Node 22, and Docker. Port 5432 is already in use.

**Decision.**

| Concern | Choice |
| --- | --- |
| Mobile | React Native with Expo and TypeScript. Pin the current stable Expo SDK when the app is scaffolded |
| API | Python, FastAPI, Pydantic. Support 3.11 and newer. Develop on 3.13 |
| Database | PostgreSQL 16 |
| Migrations | Alembic |
| Admin portal | Next.js and TypeScript, in M4 |
| Local database | Docker Compose, host port 5433 |
| Tests | Pytest for the API. Component tests for the app when it exists |

**Consequences.** The API and the app are separate deployables in one repository. The admin portal is not started just to occupy a directory.

**Rejected.** A mobile-only repository, SQLite as the system of record, and introducing a queue or Redis before there is a job to run.

## ADR-003 — Synchronous database sessions

**Status:** Accepted for the monolith

**Context.** The foundation's work is request-scoped transactional logic: OTP checks, entitlement checks, and a quantity comparison. Adapter I/O will matter later.

**Decision.** SQLAlchemy 2 sessions are synchronous. FastAPI runs those endpoints in its thread pool. Async is reserved for a later adapter that is actually network-bound.

**Consequences.** Transactions are easy to see and to test. A slow broker call in a future milestone must not sit inside an open write transaction.

**Rejected.** Async sessions everywhere in M1. A raw SQL layer beside the ORM.

## ADR-004 — Development OTP is a different provider, and production cannot select it

**Status:** Accepted

**Context.** SMS is not available, and a fixed code such as `000000` would be dangerous if it ever shipped. The mobile flow still has to be usable on a developer machine.

**Decision.** `AUTH_PROVIDER=dev_mock` is the only provider in this build. It stores an HMAC of the code. It returns the code only when the environment is development or test. If the environment is production, settings fail to load. There is no production OTP provider yet, so production cannot start. That is intentional.

Challenges expire, older unused challenges are consumed when a new one is issued, requests are rate limited, and the raw code is excluded from logs and audit events.

**Consequences.** Deploying this build to production fails closed until a real delivery provider is added and the guard is updated on purpose.

**Rejected.** A magic OTP that works in every environment. Logging the code. Putting the code in the audit payload.

## ADR-004a — Explicit Sign in when the API is unreachable

**Status:** Accepted

**Context.** A saved refresh token with a down API left the phone on Reconnecting with only Try again. Traders had to force-close the app to reach the OTP form. Unreachable banners and feed errors named the outage without a navigation control.

**Decision.** An explicit Sign in control clears the local session and opens the OTP screen without requiring a server round trip. It appears on Reconnecting, on the phone-unreachable live banner and sheet, and beside API errors that mean the Quantivo session cannot be used. Zerodha prompts still open Broker. A network failure alone does not clear the session; only the trader's Sign in / Sign out tap does.

**Consequences.** Traders can start a fresh OTP flow while the API is down or after a stuck session. Try again still restores the saved session when the host is back.

**Rejected.** Auto-clearing the refresh token on every network blip. Forcing an app restart to reach Sign in.

## ADR-045 — Phone session stays up through access renewal races

**Status:** Accepted.

**Context.** Access lasts 15 minutes. Home polls every few seconds. When several calls hit 401 together, each tried to rotate the same refresh token. The first rotation succeeded; the next 401 cleared the saved session and forced OTP again during market hours.

**Decision.** One in-flight refresh is shared by every waiter. Access is renewed about a minute before expiry and again when the app returns to the foreground. Closing the app keeps the refresh token on the device; reopen restores without OTP while the 30-day session is valid. Only logout, an explicit Sign in tap, or a true refused refresh ends it.

**Consequences.** Traders stay signed in across the cash session and across app restarts. Stolen-refresh reuse still fails after rotation.

**Rejected.** Lengthening access to hours. Skipping refresh rotation. Clearing the session on every network error.

## ADR-046 — Fingerprint unlocks a saved session; OTP still opens it

**Status:** Accepted.

**Context.** Traders asked for fingerprint login. A biometric cannot prove the Indian mobile number to the server. REQ-ID-01 keeps OTP as registration and sign-in.

**Decision.** After a normal OTP session, Settings can turn on Unlock with the phone's fingerprint or Face ID (`expo-local-authentication`). The preference stays in Secure Store on this device. While it is on, a cold start (process open with a saved session) shows Unlock until biometrics succeed. Switching away to another app and returning does not re-lock. Unlock does not call the API. "Sign in with phone code" clears the local session and returns to OTP. Fresh OTP verification does not re-prompt biometrics for that open. Web has no biometric control.

**Consequences.** Traders get a fast device gate without weakening phone-number identity. Brief multitasking stays uninterrupted. A new APK/dev client is needed for the native module outside Expo Go's supported surface when the binary lacks the plugin.

**Rejected.** Replacing OTP with biometrics. Re-locking on every background return. Server-side biometric templates. MPIN in this change.

## ADR-047 — Post-buy sell follows product: MIS sell or CNC GTT

**Status:** Accepted.

**Context.** After Buy, the sheet offered a regular LIMIT sell with the same product. CNC day sells are the wrong protection for delivery buys; traders expect GTT. MIS buys still need a same-day MIS exit at the target.

**Decision.** After a confirmed Buy: MIS → MIS LIMIT sell at the first target, same quantity, via the existing Publisher/Connect place bridge (`intent=mis_sell`). CNC → GTT single at that target by default; when the call has a stop, the trader may choose GTT OCO. The place bridge shows a GTT ticket, then opens Kite’s GTT create form for the bought stock with sell trigger, quantity, and limit price filled; the trader can still edit those fields and Place. It does not submit a CNC day sell as a stand-in for GTT. Quantivo still does not place or detect fills. Server-side Kite Connect GTT place is a later decision.

**Consequences.** CNC follow-ups are honest about trader confirmation on the broker. MIS path stays one-tap basket place. LIVE_TRADING stays off.

**Rejected.** Faking GTT with a CNC day sell. Auto-placing GTT without trader confirmation. Replacing OTP or Buy product defaults.

## ADR-048 — Home list order stays put while prices refresh

**Status:** Accepted.

**Context.** Home reads stored calls every 5 seconds. The API lists newest `published_at` first. Q Scanner often posts several names in the same minute, and a new sweep can land while the trader is on the fifth row. Those refreshes moved the row they were about to Buy.

**Decision.** The phone keeps the relative order of calls already shown for the open scanner, channel, and Actionable or All view. Later refreshes update prices and marks in place. A new call is inserted at the top of that list, or at the top of Today or Earlier, so the newest call stays first. The list then adds that height to the scroll offset so the stock on screen stays in the same place, including when that stock is the first row. The trader scrolls up to see the new call. Changing scanner, channel, or view starts a new order. The API uses a stable tie-break (`published_at`, symbol, id) so equal times do not shuffle. Actionable still drops a call that has left that list.

**Consequences.** Buying a name no longer waits for the list to jump. Newest calls still sit at the top of the list; the trader scrolls up to see them.

**Rejected.** Re-sorting by last price or percent from entry. Pausing all list reads while the trader is on Home. Appending new calls at the bottom.

## ADR-050 — Mani's Entry is spoken, and list alerts vibrate

**Status:** Accepted.

**Context.** Mani's Waiting is not the moment the trader executes. Entry is, once a one-minute candle has closed through the trigger. The trader asked to hear that change. A muted voice still needs a physical cue, and Settings already holds the sound choices.

**Decision.** While the Actionable list is open, this device speaks a Mani's call once when a call that was Waiting becomes Entry. The line names Entry, the symbol, and the scanner. The first list is not read for that change. A new call that arrives already at Entry is covered by the existing new-call line, not a second Entry line. Each list notification, including a new call and that Entry change, also uses a short double vibration. The vibration still runs when the voice or that scanner is muted, unless Settings has vibration off. Settings holds a vibration switch and a sample vibration. The choice stays on this device.

**Consequences.** The trader can leave the voice muted and still feel a new call or a Mani's Entry. Q Scanner Open does not use this Entry line, because Q Scanner has no Waiting mark. The browser preview vibrates only when the browser allows it. This is still not a push notification.

**Rejected.** Speaking every Waiting call. Treating Q Scanner Open as Mani's Entry. Vibrating only when the voice is muted. Putting vibration behind the speaker mute. A push notification for this change.

## ADR-049 — List rows hide BUY and keep one symbol size

**Status:** Accepted.

**Context.** The BUY label beside the ticker spends width the symbol needs. Long names such as ADANIGREEN were cropped or wrapped. Shrinking only the long names made the list look uneven.

**Decision.** On Home and Watchlist, every scanner hides BUY beside the symbol. The symbol uses that space and is shown in full on one line. NSE cash tickers are CHAR[10]. Every list symbol uses the same 18px size, above the 15–16px price lines, so a 10-character ticker stays on one line beside quantity, pin, chart, and Buy. A SELL still shows. Buy remains on the row chip and on the call.

**Consequences.** Short and long tickers share one look. The trader reads the full cash ticker on one line before quantity or Buy. Side stays stored on the call.

**Rejected.** Wrapping a long ticker onto a second line. Cropping the ticker. Shrinking only long names. Hiding SELL. Dropping the Buy chip. Keeping a larger size on short names.

## ADR-005 — Live trading cannot be enabled

**Status:** Accepted

**Context.** A boolean named `LIVE_TRADING_ENABLED` is a common foot-gun. The simulated adapter could be mistaken for a paper broker that fills orders.

**Decision.** Any configuration with live trading enabled is invalid. The simulated adapter raises on place, modify, and cancel. The order endpoint audits a refusal and writes no order row. M3 may add simulated fills behind the same adapter without flipping this flag. A real broker requires a new decision, a tested adapter, and an explicit configuration change.

**Consequences.** There is no hidden paper-trading success path. Tests can assert that the flag cannot be turned on.

**Rejected.** A development switch that submits orders to a real sandbox using credentials in `.env`. Treating HTTP 200 from a broker as a fill.

## ADR-006 — Payment, subscription, and entitlement are different facts

**Status:** Accepted

**Context.** A user may pay Quantivo, pay a scanner directly, or be activated by an operator. Those events do not happen at the same time, and any one of them can be revoked alone.

**Decision.** `payment_transactions`, `scanner_subscriptions`, and `subscription_entitlements` are separate tables. Signal reads require an active entitlement joined to an active subscription. If the two disagree, access is denied. M1 activation writes the subscription and the entitlement and writes no payment. Catalogue ratings and subscriber counts are not stored.

**Consequences.** Reports and support can tell "they paid" from "they can see signals" from "the provider still considers them subscribed". The schema has a payment table before a payment provider exists, so the later integration does not overload the entitlement row.

**Rejected.** A single `is_subscribed` flag. Creating a successful payment row for development activation. Inventing subscriber counts.

## ADR-007 — Brokers and scanners stay behind ports, and secrets stay out of the schema

**Status:** Accepted

**Context.** The first real broker and the first real scanner are unknown. Their authentication lifetimes and order types will differ. Storing a token "temporarily" in the connection table is how secrets leak into backups and audits.

**Decision.** Domain code depends on a scanner port and a broker port. The Mani's sample adapter and the simulated broker are the M1 implementations. `broker_connections` stores status, an external account reference, and the last successful authentication time. It has no password, OTP, token, or API-secret column. A future adapter that must persist a credential uses a secret store and a reference, which will be its own decision.

**Consequences.** Tests can inspect the schema and fail if a secret-like column appears. The connection screen can be honest about a simulated session.

**Rejected.** A broker-specific order table as the core model. Copying a broker's login form into Quantivo.

## ADR-008 — One signal model, with staleness derived on read

**Status:** Accepted

**Context.** Scanners will send different payloads. Stored status goes stale if a job does not run. Duplicate webhooks are normal.

**Decision.** Ingestion maps every adapter into one normalized signal. Identity for deduplication is `(scanner_id, external_ref)`. A content hash ignores timestamps. The same hash is a no-op. A new hash revises the row and keeps `published_at`. Withdrawn, expired, and stale are derived when the signal is read. Only derived `active` is executable. Stale follows the horizon words. Same-day Intraday and BTST start at 30 minutes. Short term and long term start at 30 days. An admin saves those three clocks. Intraday to 7 days is not one of them. That horizon expires 7 days after the post.

**Consequences.** Restarting the API does not require a sweep before the list is correct. Revising a signal does not make it look newly published.

**Rejected.** One table per scanner. Persisting `stale` as a provider status. Updating `published_at` on every sync.

## ADR-009 — Quantity uses rupee risk, not capital allocation

**Status:** Accepted

**Context.** Traders often name a sum they will deploy and a smaller sum they will lose. Using the deployed sum as the risk numerator overstates size.

**Decision.** `quantity = floor(max risk INR / abs(trigger - stop))`, then round down to lot size and apply the optional quantity and exposure caps. The stop must sit on the losing side of the trigger. Maximum risk cannot exceed capital allocation. Capital allocation is stored and displayed and is not an input to the division. The server repeats the calculation at submit time and treats the result as a suggestion. When Zerodha is connected, confirm keeps another whole-lot quantity only when Zerodha shows enough margin. When it is not connected, no margin is read.

**Consequences.** The detail screen can show the formula in words. The ticket starts from that quantity. While the call is executable, the trader may confirm another quantity that is a whole number of lots. A call that is not executable shows that quantity and does not take another. The suggested quantity is not a ceiling. A quantity that is not a whole number of lots is rejected. When Zerodha is connected, the quantity is kept only when Zerodha shows enough margin. A trader can instead size from a fixed rupee amount, as in [ADR-036](#adr-036--a-fixed-amount-can-size-the-trade). That amount is not the capital set aside.

**Rejected.** Quantity equals capital divided by price. Floating-point money. Trusting the quantity posted by the phone. Changing the quantity because the reward is larger or smaller. Risk-reward is defined in [ADR-020](#adr-020--risk-reward-is-shown-and-does-not-size-the-trade).

## ADR-010 — The broker is authoritative for facts, Quantivo for intent

**Status:** Accepted, with the broker side unimplemented

**Context.** Internal state and broker state will diverge after timeouts, missed webhooks, and restarts. Showing Quantivo's hope as if it were a fill would be worse than showing uncertainty.

**Decision.** `order_intents` record what the user asked for. `broker_orders`, `trade_executions`, and `position_snapshots` record what the broker reported. Snapshots are append-only facts. Reconciliation compares them. Until a broker can report anything, those tables exist and the order flow writes nothing to them. Unknown broker state fails closed.

**Consequences.** M3 has a place to put fills without migrating the meaning of the intent table. The UI must not show a stop as active until a broker order says so.

**Rejected.** One status column that means both "user confirmed" and "broker filled". Estimating a position from the intent when the broker cannot be reached.

## ADR-011 — Persist intent before submission, once submission exists

**Status:** Accepted for M3. Not implemented in M1

**Context.** The phone will retry. Webhooks will be delivered twice. A broker timeout does not mean the order is absent.

**Decision.** When submission is built, the intent and its idempotency key are committed before the adapter is called. A replay returns the existing intent. M1 keeps the key on the refusal audit and does not insert an intent, because there is no submission to make idempotent. A successful adapter response, later, still does not mean filled.

**Consequences.** M1 tests assert an empty order table after a refusal. M3 tests must assert exactly one intent for a repeated key.

**Rejected.** Creating an intent in M1 and marking it filled. Generating the idempotency key only on the client and trusting it without a unique constraint.

## ADR-012 — No job queue until a job needs durability

**Status:** Accepted

**Context.** Ingestion in the foundation is a synchronous, idempotent function. Notifications, webhook intake, and reconciliation are not built.

**Decision.** Do not add Celery, RQ, Redis, or a cloud queue in the foundation. When those jobs arrive, they must be durable, retry-safe, observable, and protected against duplicate processing. The worker shares the monolith's database and modules.

**Consequences.** The local stack stays Postgres plus the API. The reconciliation design is not an excuse to add infrastructure early.

**Rejected.** A queue with no consumers. In-memory background tasks for anything that must survive a restart.

## ADR-013 — India first, without a single-provider core

**Status:** Accepted

**Context.** The first workflow is Indian cash equities: `+91` numbers, INR, NSE and BSE, MIS and CNC. Other markets and brokers are expected later.

**Decision.** Validation and vocabulary start with that market. Provider codes, broker codes, exchanges, and products are data and adapter capabilities, not branches named after one vendor in the core. Product conversion is never implicit.

**Consequences.** A second broker adds an adapter and capability flags. It does not rename the order module. Phone validation will need a new decision before non-Indian numbers are accepted.

**Rejected.** Hard-coding one scanner's JSON as the signal schema. Assuming every broker supports bracket orders.

## ADR-014 — Decimal money

**Status:** Accepted

**Context.** Equity prices and rupee risk are exact at paise. Binary floating point is the wrong tool, and an integer paise convention is easy to mix with rupees.

**Decision.** Python uses `Decimal`. PostgreSQL uses `numeric`. API money fields are decimal strings. Quantity is an integer. Display rounding for the foundation is two decimal places.

**Consequences.** Tests can assert `27` shares and `486.00` INR of risk without float noise.

**Rejected.** `float` prices. Sending numbers as JSON floats.

## ADR-015 — Fail closed

**Status:** Accepted

**Context.** The dangerous failures in this product are silent ones: an old signal traded, an unknown broker state shown as flat, a protective order shown as working.

**Decision.** Non-active signals are not executable. Risk that cannot produce a legal quantity yields no order. A missing entitlement hides the signal. A missing broker connection stops the request before the trading gate. Unconfirmed protection, once protection exists, is shown as unprotected. Client errors use a stable code and a short message.

**Consequences.** The UI has to show warnings rather than disabling the warning to make the happy path cleaner. Operators will see refusals in the audit log. That is the point.

**Rejected.** Best-effort submission. Defaulting unknown order state to filled or to cancelled.

## ADR-016 — Admin is another client, and it cannot see secrets

**Status:** Accepted, deferred to M4

**Context.** Operators need support tools. Those tools are a common way for a trading platform to over-expose broker sessions.

**Decision.** The admin portal is a separate Next.js client of the same API. Admin permissions are seeded and unused until that milestone. Admin queries read users, providers, entitlements, and audit events. They do not have a path to broker secrets, because the schema does not keep them. Signal statistics and user execution statistics stay separate queries.

**Consequences.** M1 does not build a half-finished admin UI. The role table is real so the later portal does not invent a second account system.

**Rejected.** A staff flag on the user row. Reusing the trader's mobile screens for administration.

## ADR-017 — Fictional market data only

**Status:** Amended by ADR-023. Sample rows and the ban on invented ratings still stand. The provider is no longer a fictional firm named Apex.

**Context.** No scanner or market-data contract is in place. Scraping a private terminal would be both legally and operationally unacceptable.

**Decision.** Sample symbols are used so the screens are readable before the Telegram worker is connected. Copy in the catalogue says the signals are not market recommendations. No live quote, return, or win rate is shown.

**Consequences.** The feed status says `mock`. A later real provider is a new adapter plus a licence check, not a replacement of the signal table.

**Rejected.** Calling a public quote API and presenting it as a scanner signal. Hard-coded performance numbers in the catalogue.

## ADR-018 — Fixed broker egress, first on Vultr

**Status:** Accepted. Amended: the first host is the Vultr instance in Delhi NCR, not Lightsail. Read-only market quotes are amended by ADR-030.

**Context.** The first real broker is expected to allow order traffic only from a pre-registered source address. That address is already the Vultr instance at `139.84.177.175`. The pilot has a few users and does not need a second server, a load balancer, or multi-zone autoscaling. A later deployment must serve users across India, hundreds of scanners, and more than one broker without giving every application replica its own whitelist entry.

**Decision.** Development keeps the API on the developer machine. That API reaches the Vultr gateway over SSH. Wave 1 on the same instance runs Quantivo PDL, Compose Postgres/Redis, and the broker gateway. Wave 2 resizes toward about 8 GB, keeps `139.84.177.175`, and adds the mobile API (`127.0.0.1:8080`), feed worker, and database `quantivo_mobile` beside PDL. Uvicorn stays loopback; nginx publishes a pilot TLS hostname (`qmo-api.dibyenduchandra.com`) to that port. Auth remains `AUTH_PROVIDER=dev_mock` until a real SMS OTP provider exists. An operator SSH local forward remains available. When the API is colocated, `BROKER_GATEWAY_HOST=127.0.0.1` uses HTTP to the gateway and does not SSH. PostgreSQL, Redis, PDL, and the gateway stay off the public interface except nginx FYERS admin on port 80 and the mobile API TLS hostname on 443. The gateway calls Zerodha for margin, and it is the only process that may place, look up, modify, or cancel an order after review. The scale deployment keeps the monolith and moves the stable address to one Elastic IP per broker. Details and diagrams are in [DEPLOYMENT.md](DEPLOYMENT.md).

**Consequences.** The pilot has a single availability zone, a single machine, and a single egress address. A broker that requires an exclusive second IP, or a user count that is no longer a handful, is the point to leave this shape. The phone can reach the API without the laptop LAN tunnel. Production identity still needs a real OTP provider before treating the hostname as production. The gateway reports the outbound address, reads Zerodha's equity margin, and refuses place, lookup, modify, and cancel after checking the request. It has no database and does not keep the access token. Account shows that margin after the trader signs in on Zerodha.

**Rejected.** Amazon Lightsail as the pilot while this address already exists. A separate database server and a load balancer for the first handful of users. Running the pilot on a home or office connection. Putting a public IP on every future API task. One microservice per broker in order to get a static IP. Sending an order from any machine other than `139.84.177.175`.

## ADR-019 — Mani Telegram channel is the first scanner adapter

**Status:** Accepted

**Context.** The Quantivo AI app already has a Mani tab. A Telethon user session polls one provider channel, a deterministic parser extracts buy-above, stop, and targets, and the UI reads stored calls. The HTTP handler does not call Telegram. The same shape is what the scanner port requires. The session file is a long-lived credential, and Telethon cannot share one session across many API processes.

**Decision.** The first production feed is this adapter, deployed as one worker on the Vultr instance. Channel id plus message id is the signal `external_ref`. The parser, the NSE name match, and the 09:15–15:30 IST accept window stay inside the adapter. A call that names the buy is stored even when the stop or the targets are still missing. Those levels are shown as Waiting and the call cannot be confirmed. The immediate next message, the following message id sent within 10 minutes, can fill them. A later message in the same channel that replies to the call can fill them too. The call stays under the first message. A message that is its own call, names another stock, or carries a different horizon stays separate. The API serves the normalized signals to entitled users. Suggested order quantity uses the platform risk formula. Capital divided by buy-above is not an order quantity. Unmatched names are not executable. The session file, `api_id`, and `api_hash` stay on the worker. Deployment detail is in [DEPLOYMENT.md](DEPLOYMENT.md).

**Consequences.** The pilot depends on one platform Telegram login remaining a member of the channel and authorized. Losing that session stops new calls until an operator signs in again. Scaling the API does not scale Telegram readers. Live prices are not part of this adapter. A last traded price is a separate Fyers read, in ADR-030. On a weekday from 09:15 to 15:30 IST the worker checks the channel about every 5 seconds. Outside that window it checks about once a minute. Home reads the stored calls again every 5 seconds while the list is open, and leaves the rows on screen during that read. The same read includes LTP from one Fyers data socket when a Fyers app is configured. A symbol with no recent tick reuses a quote for up to a minute.

**Rejected.** Polling Telegram from the mobile app or from every API replica. Treating the channel text as the core signal schema. Using the capital-divided-by-price count as the quantity that can be submitted.

## ADR-020 — Risk-reward is shown and does not size the trade

**Status:** Accepted

**Context.** A call has a trigger, a stop, and one or more targets. The distance to the target tells the trader whether the call is attractive. The distance to the stop tells Quantivo how many shares or lots keep the loss inside the profile.

**Decision.** Risk is the absolute distance from the trigger to the stop. Reward for a target is the absolute distance from the trigger to that target. Risk-reward is reward divided by risk. The home row shows it for the first target, labeled T1 RR. The detail screen shows it for each target. Quantity stays the ADR-009 calculation. A better reward does not increase the quantity. A worse reward does not reduce it. The trader skips the call instead. If the broker fills at a price other than the trigger, the realized risk-reward is measured from that fill, not from the original trigger.

**Consequences.** Targets remain provider data. They are required for a call to be understandable, and they are not read by the quantity function. The quantity field shows the rupee risk and the rupee reward for the quantity entered. Those amounts follow the quantity and do not change it.

**Rejected.** Sizing up high risk-reward calls. Hiding calls below a fixed risk-reward cutoff. Using the live price as the entry when the signal still has its own trigger and no fill exists.

## ADR-021 — One feed, segment filters, and horizon channels

**Status:** Superseded in part by ADR-022. Segment filters and lot-size quantity still stand. Horizon is no longer a channel, and registration is no longer per horizon.

**Context.** A scanner provider can publish equity, F&O, and commodity, and can run a separate Telegram channel for each time horizon. The trader who already uses that provider wants those calls together. A channel they have not paid for or otherwise registered for must not leak into the list. The earlier desk layout, with a tab per strategy name, is not this product.

**Decision.** Home is one scanner. Market segment is a property of the signal: equity, F&O, or commodity. The feed opens on All. Equity, F&O, and Commodity are filters on that list. The last segment filter is remembered on the device. Segment is not an entitlement.

Horizon is a channel under the scanner. The review labels are Intraday to 7 days, Short term, Swing, and Long term. Intraday to 7 days, Short term, and Long term are the horizons the existing call parser already names. Swing is the fourth label used in the review. A provider's real channel list may replace any label. Each channel has its own registration under the scanner entitlement. All shows only registered channels and names the ones left out. Choosing an unregistered channel shows that the user is not registered and shows no calls from it. Registering for a channel uses the same entitlement methods as scanner activation. It does not create a payment by itself.

F&O and commodity quantity uses the contract lot. If one lot would lose more than the maximum rupee risk, the quantity is none and the screen says why.

**Consequences.** Scanner activation alone is not enough when that scanner has more than one channel. A one-channel scanner, including the current Mani's sample until channels are added, still has a single grant and behaves as the original entitlement rule. The signal row needs a segment and a horizon so the filters are not guessed from the symbol. The M1 runnable slice may ship with one horizon populated. The home screen still has to be able to grow into this layout without a second feed model.

**Rejected.** A separate app or a separate scanner sign-up for each segment. Permanent tabs that hide a new call in another segment with no All view. Showing unregistered channel text and blocking only the order button. One risk profile per segment in the first version. Reusing the other product's strategy desks as the navigation.

## ADR-022 — A channel owns its horizon words

**Status:** Accepted. Replaces the horizon-as-channel part of ADR-021.

**Context.** Mani's Equity tab reads one Telegram channel. Posts in that channel carry their own horizon line, such as "Intraday to 7 days" or "Short term". The provider also has other Telegram channels for F&O and commodity. Those channels do not reuse the Equity wording. One of them may say only "Intraday". The Equity parser today maps any line containing "intraday" to a single code, and the Equity screen then fuzzy-matches labels onto three global names. That is safe only while one channel exists. A second channel would make "Intraday" and "Intraday to 7 days" look like the same horizon.

**Decision.** Registration is per source channel. For this provider the channels are the Equity channel, the F&O channel, and the commodity channel. A channel the user is not registered for shows that fact and no calls. Horizon is not a registration.

Each call stores the horizon words as written. Alias rules live on that channel's adapter and apply only there. The Equity adapter may treat "Intraday to 7 days" and its known typos as one chip on the Equity channel. It must not claim that the F&O channel's "Intraday" is the same chip. Wording that the channel's alias list does not name stays as its own chip, using the original words. Calls are not dropped because the horizon is unfamiliar.

The home screen does not add a horizon tab row. Each call shows the horizon words under the symbol, next to its channel. "Intraday to 7 days" on Equity and "Intraday" on F&O stay different because they are stored as different text, not because the screen offers two chips to merge.

A later cross-channel family, such as "show every intraday-style call", is an explicit map written when the channel is added. It is not a fuzzy match across channels, and it is not required for the first feed.

**Consequences.** The Equity parser's global "intraday means intraday to 7 days" rule stays inside the Equity adapter if that channel really means that. It does not become a platform enum. The signal stores the raw horizon and the channel. Segment still follows the channel: the Equity channel is equity. ADR-021's segment filter and the one-lot quantity rule are unchanged.

**Rejected.** One global horizon list for every channel. Fuzzy-matching "Intraday" to "Intraday to 7 days" across channels. Registering the user for a horizon instead of for a channel. Hiding a call whose horizon text is new.

## ADR-023 — Mani's is the first scanner

**Status:** Accepted. Amends ADR-017.

**Context.** The review used a fictional provider named Apex so the screens could be read before a real feed existed. The first scanner to integrate is Mani's, the Telegram channel already read by the other Quantivo app. Keeping both names would make the catalogue and the pilot look like two providers.

**Decision.** The catalogue provider is Mani's. The scanner the trader opens is Mani's Channel. There is no Apex provider. Development still needs a feed that does not call Telegram, so the in-process sample uses the Mani's name and is labeled as sample data. The Telegram worker, when connected, writes into that same scanner. It does not introduce a second provider.

**Consequences.** Seed data, the review screen, and the M1 adapter use Mani's. Sample rows remain sample data until the worker is connected. Ratings and returns stay omitted.

**Rejected.** Leaving Apex in the catalogue beside Mani's. Calling Mani's a fictional firm.

## ADR-024 — A channel feed is configured, and the reader stays an adapter

**Status:** Accepted.

**Context.** Mani's Equity posts can be read from Telegram. Another scanner may publish through a direct HTTP API, or through a source that does not exist yet. The operator has to choose the source per channel. The other Quantivo app already parses the Equity channel, but its tables, its quantity formula, and its Telegram login belong to that app.

**Decision.** Each source channel has one feed row. The kind is `none`, `telegram`, or `http_api`. The options stored for that kind are not the same:

- `none` has no options. The development sample remains the feed.
- `telegram` stores the channel id, the parser name, and a poll limit. The only parser now is `equity_calls`, and it is allowed only on an equity channel. The operator enters the channel name. The API resolves it to the id of a chat the worker login has already joined. `api_id`, `api_hash`, and the session file stay in the worker environment.
- `http_api` stores the URL, `GET`, a poll interval, and the name of an environment variable that holds a secret. The secret value is not stored. A PDL Sweep body is read by ADR-033. Any other body is saved and skipped.

An operator with `admin.feeds.write` changes the row through the API. The change is audited without the secret and without the URL's userinfo. A trader cannot call that API. The same phone sign-in is used; `python -m app.grant_admin` attaches the admin role after the person has signed in once. That admin then sees Admin configuration in the signed-in app. The screen sets each channel and shows whether the one worker Telegram login is present. It does not collect that login. The broader Next.js admin portal is still a later client of this API.

The Equity parser writes the existing signal shape. Horizon words stay as published. The worker resolves a posted name against a cached copy of the public NSE cash list: an exact ticker, then the company-name words, then one clear spelling. A channel spelling such as `Aegies Logistics` maps to its ticker. `Jio Platforms` is stored as `JPL` even when the cached cash list has not yet included that listing. A former ticker that NSE has renamed, such as `LTIM`, is stored as the current listing `LTM` when that listing is in the cash list. The stored symbol is that NSE ticker. A name that matches none or more than one symbol, and is not one of those channel spellings, is stored as written and is not executable. The list is cached on this worker. It is not read from the other Quantivo project. Posts outside weekdays 09:15–15:30 IST are ignored. The worker polls only channels whose feed kind is `telegram` and whose status is active, and only when this worker's own login is present.

**Consequences.** Choosing Telegram hides the sample calls. The worker walks that channel's history once, then keeps reading new posts. Until this machine has its own login, the list says the login is missing and does not fall back to the sample. An HTTP feed that is not a PDL Sweep body is saved and is not turned into calls. F&O and commodity still need their own parsers before a Telegram id can be saved on those channels.

**Rejected.** Copying the other app's tables, session file, or `api_hash` into this project. Connecting to that project's database or API as the feed. One set of options for every source kind. Storing an API secret in `source_feeds`.

## ADR-025 — Admin adds a channel; the trader switches the ones they registered

**Status:** Accepted.

**Context.** The catalogue started with one Equity channel. The operator needs to add F&O or commodity, or a second equity chat, without a code change. The trader then needs to move between the channels they registered for, and to see those calls in one list.

**Decision.** Admin configuration can add a source channel. The operator enters the channel name and the segment (`equity`, `fno`, or `commodity`). The server stores a unique code and a feed of kind `none`. The channel name can be renamed later on that channel's card. The Telegram chat stays a separate field and is resolved to the id of a joined chat. `equity_calls` remains available only on an equity segment.

A new channel starts with no registrations. While a scanner has one channel and the trader has no registration row, the scanner entitlement still shows that channel. Adding a second channel writes a registration for the channel that already existed, for each trader who already has the scanner entitlement, so those calls stay visible. The new channel stays hidden until that trader registers. Registration does not create a payment.

The home row is All, then each source channel by its display name. All is the calls from registered channels, and it names the channels left out. Opening an unregistered channel says the trader is not registered and shows no calls. A segment chip is not the channel: two equity channels would be two names.

**Consequences.** The phone Admin screen is where a channel is added, renamed, stopped, or deleted. Stopping a feed asks first: new posts are not stored, and the channel and its calls stay. Deleting asks first and names how many stored calls will go with the channel. A channel that has an order record is not deleted. The trader registers from the channel they opened. Leaving a channel hides its calls from All.

**Rejected.** Auto-registering every new channel. Using Equity / F&O / Commodity as the only switch once two channels share a segment. Treating the Telegram chat title as the stored channel name.

## ADR-027 — An operator adds a scanner, then its channels

**Status:** Accepted.

**Context.** The catalogue row is a provider and a scanner, and a scanner owns source channels. The seed creates one of each: Mani's, and Mani's Channel, with the Equity channel under it. Admin could add another channel, and that channel was always stored on Mani's Channel. A second provider had nowhere to go.

**Decision.** Admin configuration is one card per scanner. The card adds nothing by itself: Add a scanner asks for a provider name, a scanner name, and the description traders see under the name. The same provider name adds another scanner under that provider. The card then edits the provider name, the scanner name, and the description shown on the catalogue, and can delete the scanner. Renaming a provider renames it for every scanner from that publisher. Naming an existing provider moves this scanner under that provider. The scanner code stays, unless that move would duplicate a code. Price, rating, and subscriber count stay empty. The scanner starts with no channels. Its channels are added, renamed, and deleted on the same card. When more than one scanner is active, a channel is not stored unless that scanner is chosen. Deleting a scanner deletes its channels. A channel with an order record keeps the channel and the scanner. On Scanners, an operator sees Manage, which opens this catalogue. Home opens the scanner the trader last opened. The menu returns to that scanner. One scanner's channels are not listed on another scanner. The worker still uses one Telegram login for every Telegram channel.

**Consequences.** Mani's Channel remains the seeded scanner. A later provider is a catalogue row, not a code change. `equity_calls` remains available only on an equity channel, whichever scanner that channel belongs to.

**Rejected.** A second seeded provider. Putting every new channel on Mani's Channel. Inventing a price or a rating for a scanner the operator just added.

## ADR-028 — Home switches a held scanner in one tap

**Status:** Accepted.

**Context.** A trader can hold more than one scanner, and each scanner has its own channels. Reaching another scanner meant opening the navigation list, then Scanners, then Open feed.

**Decision.** Home shows the scanners the trader has activated as the title, and only when there are two or more. The row scrolls sideways. The selected name is larger and underlined. One tap opens that scanner, resets the channel to All, and shows that scanner's channels underneath. Channel names use text tabs under the title. The names sit on their own row under the Fyers light, so each name is shown in full. The row still scrolls when the names are wider than the phone. The last opened scanner is the one Home returns to. A scanner that is not activated is not in the row. One held scanner keeps its name as the title.

**Consequences.** The channel tabs always belong to the scanner that is open. With one held scanner the scanner row is absent. The last opened scanner is stored on the phone. The browser preview keeps it for that tab.

**Rejected.** Putting every catalogue scanner in the row. A second trip through the Scanners screen for a scanner the trader already holds. Rounded rectangles for the scanner and channel switch.

## ADR-029 — The call mark is the price path, with the minute on the chip

**Status:** Accepted.

**Context.** A trader watches a live call and needs the minute to enter and the minute to exit. Entry is a one-minute candle that closed through the trigger inside the window. A stop or a target is a touch. The last traded price is not that path.

**Decision.** The mark is generated from [FLOWCHARTS.md](../FLOWCHARTS.md). A status word stored on the signal is not an input, including a word brought in with older data. No NSE, Expired, and Stale come from the match and the clocks. Waiting and Window over remain until the one-minute bars for that NSE cash call have been read. Those bars come from the configured Fyers app, for actionable NSE cash calls, and they are not stored on the signal. Finished minutes are saved apart from the signal, and a day already saved is not read again. Entry, Caution, Not valid, T1 trail, T2 trail, Final, and Stop replace the clock mark once the bars cover the path. The row chip is a short pill: a 6px dot and a 13px label, such as `Entry 10:05` or `T1 trail 10:31`. The explanation sentence is on the call, under the pill. Waiting and Final are green. Entry is a deeper green. A lighter green is a trail. Stone is Window over, Checking, and Not valid. Amber is Caution and Stale. Red is Stop. Expired is a warm neutral. Plain is No NSE. The exact words and colours are in [FLOWCHARTS.md](../FLOWCHARTS.md). Not valid, Caution, a trail, Final, and Stop leave Actionable and are not executable. A last price already through a target or the stop leaves Actionable and the pill says Final, a trail, or Stop, with no minute, until the bars name that minute, and it is not executable. A bar that touches the stop and a target does not choose. A stop touch before a close through the trigger does not become Entry. Quantity does not change.

**Consequences.** A fresh call says Waiting before the first bars are in. After the window, before the bars are in, it says Window over. It does not say Not valid, and it does not say Entry, until the bars have been read. A missing Fyers app leaves the clock mark and does not invent a time. The list keeps reading stored calls every 5 seconds. History for a symbol is filled in the background, a few days at a time, so that read stays short.

**Rejected.** Showing a migrated Withdrawn or Expired word. Copying another app's quote session to invent Entry and Not valid. Treating the last traded price as the entry. Hiding a call because the window has ended. Guessing an exit when one bar hits the stop and a target.

## ADR-026 — The phone menu is the way between screens

**Status:** Accepted. ADR-039 moves Home, Scanners, Orders, and Account onto the bottom bar and removes the hamburger. Settings, Sign out, and Admin are opened from Account.

**Context.** The call list had grown into the only screen. Admin and sign out sat under the calls. A second provider would have had nowhere to appear except by replacing Mani's in that title.

**Decision.** A signed-in phone shows a hamburger at the top left, with no caption. The control opens Home, Scanners, Orders, Account, and Admin when the signed-in person is an operator. Orders lists the saved intents for that trader. Those names appear only in the opened list. On Home, when more than one scanner is held, those names replace the title and scroll sideways. On a call, the same place shows a back arrow to the list and the title is the symbol. Scanners lists the catalogue, one card per provider, with that scanner's channels. Home is the call list for the active scanner. A call is one compact row: symbol and side, quantity, horizon and channel, trigger, stop, and the targets. The final target is Last. T2 is shown only when a price sits between the first target and the last. The type stays large and the ink stays dark. The review phone uses the same control. The desktop review keeps the side list.

**Consequences.** Admin is not a link at the bottom of the calls. A new provider appears on Scanners when it is in the catalogue. The call list does not spend a card on each row. Home chooses Actionable or All with one short bar. The Actionable side shows how many calls are on that list. The closed-call count sits in the All side. Actionable hides a stale, expired, or unmatched call, and a call that has touched the first target or the stop. A last price already through either level leaves too. All includes those calls. A call can say Window over and stay in Actionable when its horizon is still open.

**Rejected.** A vertical overflow icon for navigation. A caption on the hamburger. A list of unlabeled icons. A bottom bar and a menu both showing the same four places. Hard-coding Mani's as the only scanner on the navigation screen.

## ADR-030 — Last traded price is a labeled Fyers quote

**Status:** Accepted.

**Context.** A trader wants the last traded price next to a call. The other desk reads quotes from its own broker session. This app already resolves NSE cash names from the public Fyers symbol file, so the quote symbol is the same `NSE:SYMBOL-SERIES` form. ADR-017 still forbids presenting a quote as the scanner's call. ADR-018 keeps order traffic off this machine. ADR-029 refuses to treat the last price as an entry.

**Decision.** The API reads last traded price from Fyers when `FYERS_APP_ID` and `FYERS_ACCESS_TOKEN` are both set. One Data Socket in this process carries the full symbol update, including the move against the previous close, for the actionable NSE cash names. Home still reads the list every 5 seconds and shows that cached price. A symbol with no tick for 30 seconds falls back to the quote call, batched 50 at a time and reused for 60 seconds. A socket price is kept only when a quote for that symbol is already in this process and the tick is within 25 percent of that quote. Any other tick is ignored and is not folded into the minute. During the cash session the phone labels it LTP. After the close, and on a weekend, the label is Last LTP. The label is on every NSE cash row and on the call, with an em dash when no price has been read. The price is green when it is above the previous close and red when it is below, with that percent beside it. A price without the change stays in the body ink. All does not send a closed call to Fyers. Opening one call can still read that symbol. A chart icon on the row and on the call opens the session candles. The back arrow returns to the screen that opened the chart. The default is 5 minutes, and 1 minute is the same bars. Five-minute candles are five of those one-minute bars, aligned to 09:15. The horizontal axis shows the bar time in IST. The price scale is on the right and the chart opens on the latest candle. Dragging the chart moves through the session. Dragging the price scale changes the candle height. Dragging the time scale, or the wheel, fits more candles in the view. The crosshair shows that bar's time and price. A weekend chart uses the previous weekday. Finished one-minute bars are saved in their own table. They are not a column on the signal, and a saved last price is not used to draw them. A day already saved is not read again. The minute still forming stays in memory and is filled from the data socket. A missing day is read once. A finished mark is not read again. Quotes and History share one process budget: 5 a second, 50 a minute, and 5,000 a day, with room left in the minute for a quote. A rate limit pauses both and keeps bars already stored. Prepare order on the chart is the same refusal as on the call. An admin saves the Fyers app id, app secret, and PIN once on Admin configuration, registers the callback URL on that Fyers app, and signs in on the Fyers page. Quantivo does not ask for the Fyers password. The API stores the app secret, the PIN, the access token, and the refresh token in the server environment file and the running process. It does not put them in a table, return them after saving, or write them into the audit payload. The access token still ends at 6:30 AM IST. ADR-033 signs in again with a TOTP key saved once. The socket reconnects with that token. A browser sign-in remains when that key is absent. A trader cannot call that API. F&O and commodity are not quoted and have no chart. Zerodha is a later adapter behind the same quote read. The price does not change quantity, the guide chip, or whether the call can be sent.

**Consequences.** This is the one development call to a broker host, and it is read-only. The process keeps that one data socket until the Fyers access token changes. Orders stay refused. A Fyers access token expires at 6:30 AM IST. Fyers disabled the refresh-token call, so the server signs in with a TOTP key and PIN saved once on Admin. A failed sign-in waits 15 minutes before trying again. Until the app is saved, Home says the last traded price needs a Fyers app. The review screen's LTP figures are samples for the layout. The budget counts only this process. Another program on the same Fyers account shares the real allowance. The account is on Fyers Prime, so this process allows 10 calls a second, 500 a minute, and 500,000 a day. History may use 450 of each minute. A restart reads a missing day, or the unfinished part of today, once under the same budget. A day already saved is not read again.

**Rejected.** Copying another project's quote session. Treating LTP as the trigger or as Entry. Hiding a call because the quote failed. Putting the access token in Postgres. Returning the access token to the phone after it is saved. Asking the admin for the Fyers password. Pasting a new access token every morning. Calling Zerodha before a Kite app exists. Quoting from the phone.

## ADR-033 — Fyers quotes sign in each morning with a saved TOTP key

**Status:** Accepted.

**Context.** Fyers ends an access token at 6:30 AM IST. The refresh-token API now returns code -16 because SEBI requires a daily two-factor login. An admin cannot open the Fyers page every morning.

**Decision.** Admin saves the Fyers client id and the external TOTP key once, beside the PIN. After 6:30 AM the server creates the TOTP code, completes the Fyers login, and stores the new access token in the environment file. The key is not written to a table, a log, or an audit payload. A browser sign-in remains when that key is absent. On the phone, that fallback opens Fyers OAuth in the system browser / Custom Tabs (same pattern as Zerodha), not an in-app WebView — Fyers' login SPA often shows "We couldn't connect" inside React Native WebView. Admin polls until the quote session is connected. Scanner Buy Place stays an in-app WebView (ADR-041). A refused login is not retried for 15 minutes. Until that login succeeds, quotes and one-minute history are not sent, so a dead token cannot use up the Fyers allowance.

**Rejected.** Calling the disabled refresh-token API every morning. Asking an admin to sign in by hand after every 6:30 AM. Putting the TOTP key in Postgres. Keeping quote OAuth inside an RN WebView after Fyers' SPA failed there.

## ADR-031 — A Zerodha session is the trader's Kite login, and it ends at 6:00 AM IST

**Status:** Accepted.

**Context.** Trading uses the trader's own Zerodha account. Fyers quotes stay a single server app. Kite Connect gives each login an access token and an empty refresh token. Zerodha's own description is that the token lasts until the next 6:00 AM IST flush, and a person has to sign in by hand at least once a day. A logout on Kite ends it sooner. The request token on the redirect lasts a few minutes.

**Decision.** An operator saves one Kite Connect api key and api secret on Admin configuration. Those values stay in the server environment file. A trader signs in on Zerodha from Broker. Account opens Broker, and Zerodha is the only broker that page can sign in. The redirect exchanges the request token on the server. On the web preview the same window goes to Zerodha and comes back to Broker. A second window is not opened. The sign-in address is not left on screen. A return address is accepted only for the Quantivo app scheme or for Broker on this computer. The request token is not shown and is not sent back to the phone. The access token is written under `.quantivo/secrets/zerodha/` for that user and is not returned to the phone, stored in a table, or written into the audit payload. `broker_connections` records `zerodha`, the Zerodha client id, and the sign-in time. The session is connected until the next 06:00 IST after that sign-in. A sign-in at 06:00 lasts until the next morning. After 06:00 the account says the session ended. This build does not send an order.

**Consequences.** Quotes still come from Fyers. A connected Zerodha session does not place, modify, or cancel an order. The phone shows the 6:00 AM limit on Account. When the same window returns to Broker, that page reads the session again so the Sign in control is not left on a finished login. Changing or removing the Kite app clears the stored sessions.

**Rejected.** Asking the trader for the Kite api secret. Putting the access token in Postgres. Refreshing the session without a sign-in. Treating the session as a rolling 24 hours from login. Sending an order while live trading is off.

## ADR-032 — A confirmation stores one intent and does not call Zerodha

**Status:** Accepted.

**Context.** The trader should be able to accept a call in two taps, with the call's prices already filled in, and change those prices when they want to. The order still cannot leave this machine. Zerodha rejects an order that does not come from a registered static IP, and live trading stays off until that path is reviewed.

**Decision.** Buy and Sell open a ticket filled from the call. The product starts from the trader's channel preference when set, otherwise from the call's `product_hint`, otherwise MIS, and the trader may change it to the other product. The trader may also edit the trigger, stop, and targets. The server recalculates the suggested quantity from the trigger and the stop. The ticket starts from that quantity on every scanner, and the trader may confirm another quantity that is a whole number of lots. When the Zerodha session is connected, that quantity is kept only when Zerodha shows enough equity margin. A failed margin read stores nothing. Confirm writes one `proposed` intent for that trader and call, including the prices and quantity they confirmed. The same confirmation key returns that row. An unsent intent is updated when they confirm different prices or a different quantity. No broker order is written, and the stop and targets are not shown as active. An operator can delete a proposed intent that has no broker order. The delete asks first and is audited. The call stays. An intent that was sent is not deleted.

**Consequences.** The phone says the order was saved and that Zerodha was not sent it. Orders lists those saved intents for the signed-in trader, newest first, with the status. Admin lists every unsent proposed intent and can remove one. The same delete is on Orders when the signed-in person is an operator. A fill, an active stop, and a real Kite order wait for the reviewed broker path.

**Rejected.** Sending the order to Zerodha from the developer machine. Marking the stop active before a broker confirms it. Letting the phone choose a quantity that is not a whole number of lots. Saving a quantity Zerodha's available margin does not cover. Creating a second intent when the same confirmation is tapped twice.

## ADR-033 — PDL Sweep is read from the other app's live URL

**Status:** Accepted.

**Context.** Quantivo_AI already answers `GET /api/watchlist/pdl-sweep/live` with today's rows and a history list. Each today row has a symbol, LONG or SHORT, an entry, a stop, and the 1.75R board target. A long row also sends the 1.5R price. It does not send a horizon word. This app's Intraday clock for Mani's channel is 30 minutes. That clock must not apply to this desk.

**Decision.** The worker GETs an active `http_api` feed on its poll interval. Both `today` and `history` are stored. The horizon is `Intraday` unless the row includes `horizon`. LONG is BUY and SHORT is SELL. Entry and stop are the trigger and the stop. When the row sends a 1.5R price between the trigger and the board target, that price is T1 and the 1.75R board price is the last target. A row without that 1.5R price stores the board price as its only target. The identity is the desk symbol, the trade date, and the signal time. When the desk still posts a former NSE ticker such as `ZOMATO`, the stored symbol is the current listing (`ETERNAL`) so LTP and Buy work on the first poll; the external ref keeps the desk ticker. When that historical call is already stored and a later poll posts the current listing for the same trade date and signal time, the worker keeps the historical external ref and does not insert a second call. An unused current-listing copy already stored for that same call is removed when no order record points at it. An Intraday or BTST row from this feed stays on Actionable through its IST trade date, including after 15:30. The next IST date puts it on All. The desk does not send a status word. A 1.75R board target-hit time is labeled Final; a 1.5R early hit is labeled T1 done (same closed guide, different chip text). That row stays on Actionable while the trade date is still today. With no target-hit time the pill is Open while the trade date is today, and Expired once that date has passed. The desk does not send a stop-hit time, so Stop is not taken from this payload. These rows are quoted on All as well as on Actionable. When the row sends stars, the list shows that 1 to 5 mark. The hint is the hit rate and the 7-day count from the same row, and the rate is printed beside the stars. A row without stars shows none. The sweep time, the percent from entry, the target gain, and a 1.5R hit time are shown when the payload sends them. When a last price is on the row, the percent from entry is that price against the trigger. The feed's saved percent is used only when the last price is not in. The one-minute bar marks are not used for this feed. It does not use the 30-minute Intraday clock. A horizon the payload sends later, such as Short term, uses that horizon's existing clock. The secret, when the feed names an environment variable, is sent as a bearer token and is not stored. Quantity stays `floor(maximum rupee risk / abs(trigger - stop))`.

**Consequences.** On one laptop the URL is `http://127.0.0.1:8000/api/watchlist/pdl-sweep/live`. In the cloud the same channel keeps that path and changes the host. Mani's Intraday calls still go stale at their own clock.

**Rejected.** Copying the other app's database. Treating this Intraday as Mani's 30-minute Intraday. Storing the history list as Actionable calls. Copying the desk's last price onto the call. Inventing a star rating the payload did not send.

## ADR-034 — A live order is one tagged intent, sent only from the fixed address

**Status:** Accepted. This build stores the order type and the tag, looks up before a place, and records a fill or a stop only from Zerodha's order book. It still does not send an order.

**Context.** Zerodha accepts an order, a modification, or a cancellation only from a registered static address. The Vultr probe at `139.84.177.175` is that address. A network reply can be lost. A second tap, or a retry after a timeout, must not create a second order. A fill is known only when Zerodha reports it. The phone stays on the one API, and the database stays one database.

**Decision.** The ticket starts on Market. Limit remains available and uses the trigger as the limit price. A market order carries a server-owned protection of 1 percent, because Zerodha rejects a market order whose protection is zero. The trigger is not treated as the fill price. Confirm writes one intent before any broker call and gives it a tag of 20 characters. The database allows one in-flight intent for that trader and call, from proposed through exit pending. A rejected, failed, cancelled, or closed intent is finished. Outside 09:15–15:30 IST on a weekday the ticket says the order is saved only and is not turned into an after-market order. When a later build sends the order, only the probe calls Zerodha. A missing reply is resolved by looking up the tag before another send. If Zerodha has the tag, that order id is kept. If Zerodha has no such order, one more send is allowed. A second unknown result stays failed. Order updates for this individual app are read from Zerodha's WebSocket opened by the probe. The laptop collects those messages over SSH. A missed message is still caught by reading Zerodha's order book. `LIVE_TRADING_ENABLED` stays false until that send path is reviewed.

**Consequences.** Orders shows Market or Limit, and the protection percent on a market order. The saved message still says Zerodha was not sent the order. After the intent is committed, the API asks the probe to look up the tag. It places only when that lookup says the tag is absent. A refusal or an unknown lookup leaves the intent proposed and writes no broker order. Orders shows that refusal as not sent. A stored Zerodha order id is shown as not a fill until Zerodha reports a trade. The API then reads the order book and trades on this laptop. A fill is written only from a trade id, quantity, and price, so a complete order with no trades stays unfilled. A stop is shown as active only when that book contains one stop for the intent tag and the filled quantity. The targets stay inactive. The API does not place the stop. A failed read leaves the stored rows unchanged. A lost place is retried once, after another lookup. A second unknown result is failed. The probe accepts a place, a tag lookup, a modify, and a cancel. It checks the shape and refuses each one. A market request must carry 1 percent protection. A limit request carries the limit price and no protection. Only the regular variety is accepted. The probe does not store the access token and does not call Zerodha for those requests.

**Rejected.** A second trading service or a second database. Sending an order from this PC. Retrying a rejection automatically. Treating a Zerodha acknowledgement as a fill. Opening the current loopback probe port as the callback. Silently converting a closed-session order into an after-market order.

## ADR-035 — Cash size follows the Nifty lists

**Status:** Accepted.

**Context.** A trader reading a call wants to know whether the company is large, mid-sized, or smaller. SEBI's mutual-fund buckets are the top 100 companies, the next 150, and the rest. NSE publishes those ranks as the Nifty 100, the Nifty Midcap 150, and the Nifty Smallcap 250, and publishes a Nifty Microcap 250 beneath them. A share price under ₹10 is the usual meaning of a penny stock. This screen has no standard picture for those sizes.

**Decision.** An NSE cash call whose name matched one symbol shows one size on the home row and on the call. Large cap is membership in the Nifty 100. Mid cap is the Nifty Midcap 150. Small cap is the Nifty Smallcap 250. A matched cash name outside those three is Micro cap. When that smaller name has a last price under ₹10, the label is Penny. A large, mid, or small cap name keeps that label. F&O, commodity, and an unmatched name show no size. The four index lists are cached on this worker from the public NSE files. The size is not a column on the signal, and it does not change the quantity or the mark.

**Consequences.** The row uses the words, such as `Large cap`. The call adds one sentence naming the index, or the ₹10 rule for Penny. The running API reads the four NSE files again when the saved copy is older than one day. A failed download keeps the last list and tries again after an hour. A missing list leaves the size off. Penny can change when a new last price crosses ₹10.

**Rejected.** Inventing a size for a name that did not match. Using a picture in place of the words. Storing the size on the signal. Treating an option or a commodity as a cash size.

## ADR-036 — A fixed amount can size the trade

**Status:** Accepted.

**Context.** The default quantity comes from the maximum loss and the stop. A trader may want every trade to deploy the same rupee amount, so the share count follows the trigger instead of the stop.

**Decision.** Account offers two bases. Maximum loss stays the default and keeps the ADR-009 division. Fixed amount stores one rupee sum. The suggested quantity is then `floor(fixed amount / trigger)`, rounded down to the lot and cut by the quantity and exposure caps. The stop still has to sit on the losing side, and the rupee risk shown under the quantity still follows that stop. The fixed amount cannot exceed the capital set aside. Capital set aside remains a stored figure and is not the numerator. The server repeats the chosen calculation when the ticket is read and when it is confirmed.

**Consequences.** Account shows the amount field for the basis that is selected. Switching the basis changes the suggested quantity on the next read. One lot that costs more than the fixed amount leaves the quantity at none and says why. A whole-lot quantity can still be typed while the call is executable. Margin, when Zerodha is connected, still applies to the quantity that is confirmed.

**Rejected.** Using the capital set aside as the fixed amount. Dropping the stop because the amount does not use it. Letting the fixed amount exceed the capital set aside.

## ADR-037 — A new call is spoken on the open list

**Status:** Accepted.

**Context.** A trader watching the list wants to hear a call arrive without reading every row. They also want one scanner quiet while another stays on, and a single control that silences everything. The voice itself belongs in Settings, where a phone keeps sound. Push delivery is still later.

**Decision.** While the call list is open, this device speaks a new actionable call and plays a short tone first. The calls already on screen when the list is first seen are not read. A call that leaves the list and later returns is not spoken again. More than three new calls on one scanner become one sentence. A speaker icon on the right of the top bar silences every scanner, on every screen. When more than one scanner is held, a smaller speaker sits beside that scanner name. Muting one scanner is remembered, and the top-bar speaker overrides it. Settings holds those switches, names the voice this phone will use, and plays one sample line. The choice is stored on this device only. Mani's Waiting to Entry, and the vibration that goes with every list notification, are in ADR-050.

**Consequences.** The spoken line names the side, the symbol, and the scanner. The phone uses its own speech engine and plays the tone without a browser. The browser preview uses the browser speech engine, and that tone plays after the page has been tapped. A missing speech engine still plays the tone. Opening the list does not announce the history. A scanner that is not the one on screen is still checked, so its mute and its new calls are honored. This does not send a push notification, and it does not change which calls are actionable.

**Rejected.** A sounds row in the menu as the only control. Reading the existing list aloud. Storing the mute on the server. Treating this as the later push-notification voice.

## ADR-040 — Watchlist is pins plus today's saved orders

**Status:** Accepted.

**Context.** A trader follows a few names across Mani's Channel and Q Scanner, and also wants the names they saved an order for today in one place. A broker bar often has five places. Portfolio still cannot show the signed-in broker's holdings.

**Decision.** The bottom bar is Home, Watchlist, Scanners, Orders, and Account. Each call row has a pin. The pin is the stock, for that trader, and it stays until they remove it. Watchlist shows every pin and every stock with an order saved today, from every scanner, once each. A cancelled or failed order is not saved today. The row names the scanners that still show that stock. This build saves the order and does not send it, so the row says saved, not filled.

**Consequences.** Unpinning removes the pin. A stock with an order saved today remains until the next IST date. Another trader does not see these pins. Portfolio is not on the bar.

**Rejected.** A device-only pin that disappears on the other screen. Calling a saved order a trade. Putting Portfolio on the bar before it can show broker holdings.

## ADR-039 — The phone sections sit on a bottom bar

**Status:** Accepted.

**Context.** Home, Scanners, Orders, and Account are opened many times in a session. A hamburger puts them two taps away, and the thumb is at the bottom of a phone. A broker app uses that bottom row for a watchlist, a portfolio, and bids. This app's day is the call list. Portfolio is planned, and it is not on the bar until it can show the signed-in broker's holdings and today's profit and loss.

**Decision.** A signed-in phone shows Home, Watchlist, Scanners, Orders, and Account on a bottom bar. Watchlist is the trader's pinned stocks and today's saved orders, from every scanner. Each place is a small icon with its name under it. The selected place is green. There is no hamburger. Account lists Profile, Risk, Broker, Settings, Sign out, and Admin when the person is an operator. Each of those opens its own page. Broker lists the brokers this build can sign in. Zerodha is the only one, and choosing it shows that session. Back on an Account page returns to Account, and the bottom bar stays so the other sections are still one tap away. The top bar keeps the Fyers light and the speaker. The scanner names sit on the next row, each shown in full, and that row scrolls when the names are wider than the phone. A call row shows the symbol in full on one line at the same size on every scanner. BUY is hidden beside the symbol. A SELL still shows. A long mark wraps under them. A call, a chart, and a ticket hide the bottom bar and show a back arrow at the top left. The desktop review keeps its side list.

**Consequences.** Switching section is one tap. A call gets that row of height back. Settings and sign out are reached from Account. An empty Portfolio tab is not shown.

**Rejected.** Copying a broker bar that includes Portfolio or Bids before those screens exist. Five places are accepted once Watchlist can list real pins and today's saved orders. Portfolio is still not one of them. A hamburger beside a bottom bar. Hiding the top bar, which still carries the scanner, the light, and the speaker. Hiding the bottom bar on an Account page.

## ADR-038 — A top-bar light shows whether Fyers prices are live

**Status:** Accepted.

**Context.** The phone never opens the Fyers socket. The server does, and the list reads that cache every few seconds. A trader on a phone cannot tell a fresh price from a number left on screen after Fyers, Zerodha, or the scanner reader has dropped. A desktop status page is the wrong shape for the device they will use.

**Decision.** The top bar carries one light, a dot and a word, just before the speaker. The word is Live, Last, Slow, or Off. Live is green during the cash session when a Fyers tick or quote is fresh. Last is green when Fyers is connected and the market is closed, because the last price is still from Fyers. Slow is amber when Fyers is signed in but the stream is down, the first price is not in, or Fyers is limiting reads. Off is red when Fyers is not set up, signed out, or could not be read. Tapping the light opens a short list: Prices, Zerodha, and Calls. A line under the bar is added only for an adapter that is actually down, and the line names it. Zerodha that was never signed in, and a scanner feed that is not turned on, stay in the list and do not take a line. If the phone cannot reach Quantivo, the light says Off and the line says so. The phone asks every 5 seconds while the app is open and does not ask in the background.

**Consequences.** The light follows the server's Fyers session, the data socket, and the latest quote. It does not open a socket on the phone. A closed market stays green and says Last. A lost Zerodha session says margin is not live. A stopped scanner reader says new calls are not coming in, and names Q Scanner when that feed cannot be read. A feed that answers with no new calls does not add a line. PDL Nifty-200 coverage catch-up and warmer rate-limit pauses stay on the Q Scanner list; they do not amber Calls on Mani's Channel. Shared FYERS TOTP or session failures may still amber Calls. The line stays until the adapter recovers. It is not a dismissible tip.

**Rejected.** A red light after the close. A banner because Zerodha was never signed in. A permanent status screen. Opening the Fyers socket from the phone.

## ADR-041 — Scanner Buy uses Fyers API Connect Place first

**Status:** Accepted.

**Context.** Desk Quantivo_AI Buy chips open Fyers API Connect Place with a public App ID; Quantivo does not place. Mobile already stores Zerodha intents behind a live-trading gate that stays off. Traders want a Buy control on the scanner list itself, without leaving the app for Chrome, and may later want a server Fyers trading API (Algo Trading App) as primary or fallback.

**Decision.** Active mobile Fyers buy path is **Option 2**: a vertical Buy chip on eligible BUY equity scanner rows opens Fyers Place inside an in-app WebView (`fyers-lib.js` bridge). Admin stores a public `FYERS_BUY_APP_ID` separate from QuantivoMo quote credentials, and `FYERS_EXECUTION_MODE` of `connect` (default) or `api`. Mode `api` is reserved and not implemented; the UI can switch later. LIVE_TRADING stays false; no gateway place. The Fyers dashboard **Algo Trading App** (Trading type) is documented for a future Option 1 path and is not required for Connect Place.

**Consequences.** Phone Buy matches the desk confirm-in-Fyers model. Quote login and Buy App ID stay separate. A later ADR is required before server-side Fyers place or enabling live trading.

**Rejected.** Using the quote App ID for Place. Opening Place in the system browser. Flipping LIVE_TRADING for Connect. Building Option 1 in the same change.

## ADR-042 — Channel product preference is a trader setting on Scanners

**Status:** Accepted.

**Context.** Tickets used to start as MIS even when Mani's Short/Long calls carry a CNC product hint. Traders want a durable default per source channel without putting credentials or feed config in Admin.

**Decision.** Scanners shows Preferences on each channel of an activated scanner. The trader sets default product to MIS, CNC, or clear. Clear means the ticket and Fyers Buy use the call's `product_hint`, then MIS. Preferences are stored per user and `source_channel_id`, audited, and are not Admin feed settings. Manage on the scanner card remains operator-only and opens Admin.

**Consequences.** Registration and trading defaults stay on Scanners. Risk profile still owns capital, max risk, and the product allow-list. Admin does not edit trader preferences.

**Rejected.** Putting MIS/CNC defaults only under Account → Settings. Overloading Manage with trader preferences. Forcing one global product for every scanner.

## ADR-043 — Appearance is System, Light, or Dark on the device

**Status:** Accepted.

**Context.** Traders use the phone in bright and low light. The cream paper palette stays the brand default; some want a dark surface without a second product skin.

**Decision.** Settings includes Appearance with System, Light, and Dark. System follows the phone. The choice is stored on this device only (Secure Store / local storage), not on the server. Dark keeps the same brand green on darker paper and cards. Status bar ink follows the resolved scheme.

**Consequences.** Account → Settings shows Appearance above Sounds. A rebuild or Expo reload is needed to ship the control on installed APKs.

**Rejected.** Server-side theme preference. Forcing dark as the default. A separate “night trading” theme with purple or glow accents.

## ADR-044 — Actionable splits Today and Earlier by IST post day

**Status:** Accepted.

**Context.** Mani’s Short and Long clocks leave multi-day names on Actionable beside today’s posts. A quiet “2 days ago” under the row is easy to miss before Buy.

**Decision.** On Actionable, for every scanner and channel filter, the phone groups calls by the IST calendar day of `published_at`: Today first, then Earlier. Each group has a header and count; Earlier rows also say Earlier in the meta line. Theme tokens style the headers in light and dark. All remains one chronological list without day groups. Grouping is client-side; Actionable rules are unchanged.

**Consequences.** Traders see the day boundary before quantity or Buy. Q Scanner uses the same chrome.

**Rejected.** Mani-only styling. Hiding Earlier from Actionable. Extra Today/Earlier filter chips. Server-side section payloads.

## ADR-051 — Q Scanner reads the current Nifty 200

**Status:** Accepted.

**Context.** Q Scanner shows PDL Sweep calls from Quantivo. That desk used to scan a stale Nifty 100 book. Official Nifty 200 is the NSE large-cap and mid-cap list, and the trader asked for that book.

**Decision.** Q Scanner lists the PDL Sweep calls Quantivo publishes from the current official Nifty 200. The phone does not keep its own copy of that list. Size labels stay the Nifty 100, Midcap 150, and Smallcap 250. Quantity, Buy, and the Intraday clock for this feed stay as they are.

**Consequences.** A mid-cap name in the Nifty 200 can appear on Q Scanner. A name that leaves the Nifty 200 stops appearing on later polls. Catch-up text on the Q Scanner list can name Nifty 200 coverage.

**Rejected.** Scanning a hardcoded stale Nifty 100. Treating Midcap 100 as a second scanner. Changing size labels to Nifty 200 membership.

