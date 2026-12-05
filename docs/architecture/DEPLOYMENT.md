# Deployment architecture

Three environments, one application. Development runs on the developer machine. The first production deployment is one Vultr instance in Delhi NCR, at the static address a broker can whitelist. The later production shape keeps that fixed-address idea and moves the app and the database onto an autoscaled VPC in `ap-south-1`.

The static IP is an egress constraint for broker APIs. It is not a reason to pin every user request to one machine, and it does not remove SEBI, exchange, or broker algo-trading obligations.

| | Development | First production | Scale production |
| --- | --- | --- | --- |
| Purpose | The same feeds, on the developer machine | Pilot, first broker whitelist, a few users | Millions of users in India, hundreds of scanners, several brokers |
| Where | Developer machine | Vultr, Delhi NCR, one instance | VPC in `ap-south-1`, with a later standby in `ap-south-2` |
| API | Uvicorn on the host | One process on that instance, TLS on the host | Many stateless API tasks behind a load balancer |
| Database | Postgres 16 in Docker, host port 5433 | PostgreSQL on the same instance, localhost only | Aurora PostgreSQL, Multi-AZ, read replicas |
| Broker calls | Refused. The gateway probe is reached over SSH and does not fill an order | Instance static IP, whitelisted by the broker | One Elastic IP per broker, reached only by that broker's gateway tasks |
| Feed and notifications | The feed worker polls Mani's Telegram channel and Q Scanner's PDL Sweep on Quantivo | The same worker, on the instance | SQS workers, Redis feed cache, FCM and APNs. One task owns each Telegram session |
| Live trading | Cannot be enabled | Off until a reviewed adapter and an explicit later configuration | Still off until that same gate is passed |

## Development

The developer machine is not the address Zerodha whitelists. That address is the broker gateway on Vultr. This machine has no public endpoint, and sign-in uses the development code.

```mermaid
flowchart LR
  phone[Expo on the host]
  api[FastAPI on the host]
  pg[(Postgres 16<br/>localhost:5433)]
  worker[Feed worker]
  telegram["Mani's channel<br/>Telegram"]
  qscanner["Q Scanner<br/>PDL Sweep from Quantivo"]
  gw["Broker gateway<br/>separate service on Vultr<br/>127.0.0.1:8010"]
  zerodha[Zerodha]

  phone --> api
  api --> pg
  api -->|margin and order check, over SSH| gw
  worker --> pg
  worker --> telegram
  worker --> qscanner
  gw -->|equity margin| zerodha
  gw -.->|place, lookup, modify, and cancel after review| zerodha
```

| Piece | How it runs |
| --- | --- |
| PostgreSQL | `docker compose up`. The container listens on host port 5433 because 5432 is already taken on the development machine. A second database, `quantivo_test`, is created for Pytest |
| API | Virtualenv on the host, `uvicorn`, reload on. Settings come from `backend/.env`, which is not committed |
| Mobile | Expo dev server. `EXPO_PUBLIC_API_BASE_URL` points at the host API |
| Auth | `AUTH_PROVIDER=dev_mock`. The one-time code is returned to the client |
| Scanners | The feed worker polls Mani's Telegram channel and Q Scanner's PDL Sweep on Quantivo |
| Broker gateway | A separate service on the Vultr instance, `quantivo-broker-gateway`, bound to `127.0.0.1:8010`. The API on this machine calls it over SSH. It reads Zerodha's equity margin and refuses an order |
| Secrets | Local `.env` only. The Compose database password is a local default |

Daily development does not run the API on Vultr. The developer machine keeps its own database. The Vultr instance is already the broker probe, and the local API reaches it over SSH. First production moves the API, the database, and the feed worker onto that same instance. The probe's address is the production address. A second static IP is not part of this pilot.

The broker egress probe is `broker-gateway/` in this repository. It is the process that can run on that static IP. On this machine it listens on `127.0.0.1:8010` and is not started by `restart.cmd`. `GET /health` reports that live trading is off. `GET /egress` reads the outbound address from `https://checkip.amazonaws.com`. `POST /margins` reads Zerodha's equity margin and returns that amount. `POST /orders`, `POST /orders/lookup`, `POST /orders/modify`, and `POST /orders/cancel` check the request and then refuse it. They do not call Zerodha. An after-market variety is rejected. The process has no database and does not store the access token. A bind other than loopback requires `GATEWAY_TOKEN` of at least 16 characters, sent as `Authorization: Bearer`. The token is an environment variable. `LIVE_TRADING_ENABLED` must stay false or the process does not start. Run it locally with `python broker-gateway/gateway.py` from the repository root, after checking that port 8010 is free. `broker-gateway/deploy.ps1` copies that one file to the Vultr probe at `139.84.177.175`, restarts only that service, and prints `/health` and `/egress`. It does not copy `backend/.env`. The service on the probe binds to `127.0.0.1`. The local API reaches that read over SSH when `BROKER_GATEWAY_HOST` and `BROKER_GATEWAY_KEY` are set. Account shows the equity margin after the trader signs in on Zerodha.

## First production on Vultr

The pilot is one Vultr instance in Delhi NCR at `139.84.177.175`. Wave 1 already runs Quantivo PDL (`quantivo-pdl` on `127.0.0.1:8000`), Compose Postgres/Redis, nginx FYERS admin on port 80, and the broker gateway on `127.0.0.1:8010`. Wave 2 adds the mobile API and feed worker on the **same** host. Prefer about **8 GB** RAM before Wave 2. There is no second server, no load balancer, and no managed database. Resize is vertical.

The mobile API process stays on **`127.0.0.1:8080`**. Nginx publishes it at **`https://qmo-api.dibyenduchandra.com`** (Let's Encrypt). An operator SSH local forward remains available. Auth is still `AUTH_PROVIDER=dev_mock` until a real SMS OTP provider exists — treat the public hostname as a pilot TLS cut, not production identity. Nginx does **not** publish the PDL live route.

An arrow starts at the process that opens the connection. PostgreSQL accepts connections and does not call another component. A dashed arrow is part of this deployment and does not run until that piece is in place.

### Post-migration deployment (Wave 1 + Wave 2)

```mermaid
flowchart TB
  subgraph clients [Clients]
    phone[Phone or Expo<br/>operator machine]
    ops[Operator browser<br/>FYERS admin]
    sshClient[SSH from operator addresses]
  end

  subgraph vultr ["Vultr Delhi NCR · 139.84.177.175 · Wave 2"]
    ngx["nginx :80 /admin/fyers · basic auth<br/>:443 qmo-api.dibyenduchandra.com → :8080"]

    subgraph wave1 [Wave 1 · keep running]
      pdl["quantivo-pdl systemd<br/>uvicorn 127.0.0.1:8000<br/>PDL live + 5m warmer"]
      gw["quantivo-broker-gateway<br/>127.0.0.1:8010"]
      disk["Data disk<br/>stars prefs appearance"]
    end

    subgraph wave2 [Wave 2 · mobile]
      api["quantivo-mobile-api<br/>uvicorn 127.0.0.1:8080"]
      feed["quantivo-mobile-feed<br/>python -m app.feeds.worker"]
    end

    subgraph data [Shared data · Docker Compose]
      pg[("Postgres 16 localhost:5432<br/>DB quantivo_pdl<br/>DB quantivo_mobile")]
      rd[("Redis 7 localhost:6379<br/>PDL session and bar cache only")]
    end
  end

  subgraph external [External]
    telegram["Mani's Telegram channel"]
    fyersHist["FYERS history<br/>PDL warmer app id"]
    fyersQuotes["FYERS quotes<br/>optional second mobile app id"]
    kite[Zerodha Kite]
    symbols["Fyers cash symbol file"]
  end

  phone -->|"https://qmo-api.dibyenduchandra.com"| ngx
  phone -.->|"optional SSH -L 8080"| sshClient
  sshClient -->|loopback| api
  ops -->|http://139.84.177.175/admin/fyers| ngx
  ngx -->|proxy /admin/fyers| pdl
  ngx -->|TLS proxy qmo-api| api

  api -->|read write| pg
  api -->|margin order check localhost HTTP| gw
  api -.->|optional quotes| fyersQuotes

  feed -->|write calls| pg
  feed -->|poll| telegram
  feed -->|"GET /api/watchlist/pdl-sweep/live"| pdl
  feed -.->|NSE cash names when stale| symbols

  pdl -->|candles warmer| pg
  pdl -->|session cache| rd
  pdl --> disk
  pdl -->|history| fyersHist

  gw -->|equity margin| kite
  gw -.->|place lookup modify cancel refused| kite

  ngx -.->|does not publish| api
  ngx -.->|does not publish PDL live| pdl
  feed -.->|does not use| rd
  api -.->|does not use| rd
```

| Process or store | Bind / path | Owner |
| --- | --- | --- |
| nginx | `:80` FYERS admin; `:443` `qmo-api.dibyenduchandra.com` → mobile API | Wave 1 + Wave 2 TLS cut |
| `quantivo-pdl` | `127.0.0.1:8000` | Wave 1; PDL live and warmer |
| `quantivo-broker-gateway` | `127.0.0.1:8010` | Wave 1; live trading off |
| Postgres | `127.0.0.1:5432` | Shared server; DBs `quantivo_pdl` and `quantivo_mobile` |
| Redis | `127.0.0.1:6379` | PDL only; mobile does not connect |
| `quantivo-mobile-api` | `127.0.0.1:8080` | Wave 2; public only via nginx TLS |
| `quantivo-mobile-feed` | no listen port | Wave 2; Telegram + localhost PDL GET |

Install and sync: [deploy/vultr/README.md](../../deploy/vultr/README.md).

### Database ownership (ER)

Two databases on one Postgres. No foreign keys across them. Full catalogue detail stays in [DATA_ARCHITECTURE.md](DATA_ARCHITECTURE.md).

```mermaid
erDiagram
  users ||--o{ user_sessions : opens
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : includes
  permissions ||--o{ role_permissions : named
  users ||--o| risk_profiles : configures
  users ||--o{ scanner_subscriptions : holds
  scanners ||--o{ scanner_subscriptions : offered
  scanner_providers ||--o{ scanners : publishes
  scanners ||--o{ source_channels : contains
  source_channels ||--|| source_feeds : configures
  scanners ||--o{ signals : emits
  source_channels ||--o{ signals : labels
  users ||--o{ order_intents : requests
  signals ||--o{ order_intents : proposes
  users |o--o{ audit_events : performs

  users {
    uuid id PK
    string phone_e164 UK
    string status
  }
  otp_challenges {
    uuid id PK
    string phone_e164
    string code_hash
  }
  user_sessions {
    uuid id PK
    uuid user_id FK
    string refresh_token_hash UK
  }
  source_feeds {
    uuid id PK
    uuid source_channel_id FK
    string kind
  }
  signals {
    uuid id PK
    uuid scanner_id FK
    string external_ref
  }
  market_candles_intraday {
    string symbol
    timestamptz bar_time
  }
  market_candles_daily {
    string symbol
    date trade_date
  }
  market_candles_intraday_research {
    string symbol
    timestamptz bar_time
  }
```

Auth, catalogue, feeds, signals, and orders live in **`quantivo_mobile`**. The three candle tables live in **`quantivo_pdl`**. The feed worker does not join candle tables; it GETs PDL live and writes `signals`. `otp_challenges` has no foreign key to `users`.

The order path is the phone (via SSH forward), the mobile API, a commit on `quantivo_mobile`, the gateway on localhost, then one call from `139.84.177.175` to Zerodha. Quotes go from the API to Fyers and do not pass through the gateway. When `BROKER_GATEWAY_HOST` is `127.0.0.1`, the API POSTs to the gateway over HTTP and does not SSH. A laptop still reaches the probe over SSH. `LIVE_TRADING_ENABLED` stays false until review.

### What runs where

| Component | Placement | Who it calls |
| --- | --- | --- |
| Mobile app | Expo Go for laptop Wi‑Fi, or EAS preview APK (`mobile/eas.json`) with OTA updates on channel `preview` | Wave 2: `https://qmo-api.dibyenduchandra.com` (pilot TLS). The phone does not call the gateway, PostgreSQL, PDL, or Fyers |
| Mobile API | `quantivo-mobile-api` on `127.0.0.1:8080` | Database `quantivo_mobile`. Gateway on localhost HTTP. Optional Fyers quotes (prefer a second app id). Identity and sessions stay in `quantivo_mobile` |
| Feed worker | `quantivo-mobile-feed`, one process | Writes calls to `quantivo_mobile`. Mani Telegram on this host's session. Q Scanner via `GET http://127.0.0.1:8000/api/watchlist/pdl-sweep/live`. Does not use Redis or candle tables |
| PDL API | `quantivo-pdl` on `127.0.0.1:8000` | Database `quantivo_pdl`, Redis, data disk, FYERS warmer. Not published publicly |
| Database backup | A daily job on the instance. Not yet in this repo | Dump both databases. Vultr disk backup does not replace the dump |
| Broker gateway | `quantivo-broker-gateway` on `127.0.0.1:8010` | Equity margin; place/lookup/modify/cancel refused until review |
| PostgreSQL | Compose, `127.0.0.1:5432` | Databases `quantivo_pdl` and `quantivo_mobile` |
| Redis | Compose, `127.0.0.1:6379` | PDL only |
| Static IP | `139.84.177.175` | Broker whitelist address |
| Secrets | `/opt/quantivo-mobile/backend/.env` and `/opt/Quantivo_AI/.env`, mode 600 | Separate users; mobile cannot read PDL secrets. Telegram session only with the feed worker |
| Operator access | SSH from operator addresses only | Ports 8080, 8000, 8010, 5432, 6379 stay off the public interface. Port 80 is FYERS admin only |

### Broker constraint on this platform

This instance has one static egress address. Several brokers can whitelist that same address when their contracts allow it. A broker that requires its own exclusive IP needs a second egress address, which this single instance cannot present. That requirement is a trigger to move to the scale network, where each broker has its own Elastic IP.

The gateway is a separate process on the same machine so an order leaves only from that process. It is not a second server, and it is not a second database. On Wave 2 the mobile API reaches it on localhost HTTP. A developer laptop still reaches the same port over SSH.

### First scanner: Mani over Telegram

The existing Mani desk already matches the scanner port. It lives today in the Quantivo AI app and is the first real feed this deployment will run. The phone tab only reads stored calls. The feed worker is the process that polls Telegram. Parsing is a pure function inside that process. Nothing in that loop places an order. The diagram below follows one post through the worker. It is not a second set of deployable units.

```mermaid
flowchart LR
  channel[Telegram channel] --> source[TelegramChannelSource<br/>Telethon session]
  source --> parse[Mani parser]
  parse --> match[NSE symbol match]
  match --> ingest[Signal ingestion<br/>external ref is channel and message id]
  ingest --> db[(signals)]
  db --> api[API]
  api --> ui[Mani tab]
```

| Mani behaviour | Where it sits in this architecture |
| --- | --- |
| Telethon client, `api_id`, `api_hash`, and a user session file | Scanner adapter. It is the only code that speaks Telegram. One worker holds the session, because a Telethon session file cannot be shared by API replicas |
| Channel post becomes a `ChannelMessage` | Provider payload. The core never sees Telegram types |
| Parser requires a buy-above | Provider-specific rule inside the adapter. A missing stop or target is shown as Waiting. It is read from the immediate next message, the following message id within 10 minutes, or from a later reply to that call, and the call is stored under the first message. A post with no buy is ignored and not shown as a signal |
| Stop or target on the wrong side of the buy | Moved by a power of ten when the current price, or the buy, shows a missing zero or a slipped decimal. A level already on the right side is kept. The buy is kept |
| Company name resolved against the NSE equity list | Adapter step. `matched` becomes the signal symbol. `ambiguous` and `unmatched` stay visible and are not executable |
| Poll every few seconds from 09:15 to 15:30 IST, and ignore posts outside that window | Adapter clock. The core still marks a stored intraday signal stale from its own window |
| Dedup by channel id and message id | `external_ref` on the signal, unique per scanner |
| Horizon `intraday to 7 days` | Timeframe `INTRADAY`, product hint `MIS` |
| Horizon `short term` or `long term` | Timeframe `POSITIONAL`, product hint `CNC` |
| HTTP route that only lists stored calls | The API. The Mani tab does not connect to Telegram |
| `ManiOrderIntent` marked as not an order | Later confirm flow. This deployment still refuses live placement |
| Last traded price and target-hit marks | One Fyers data socket for the last price. Finished one-minute bars are saved, and a day already saved is not read again. The minute still forming is filled from that socket. A missing day is one paced History read. Both share this process's Data API budget. The pilot feed does not depend on them |

Suggested quantity on the platform stays `floor(maximum rupee risk / per-share risk)`, using the parsed buy-above as the trigger and the parsed stop as the stop. The Mani desk's current share count, capital divided by buy-above, is not the order quantity. The tab may show it only as a provider-style illustration, labeled apart from the Quantivo quantity.

Telegram does not need the broker static IP. The worker still runs on this instance so the session has one home and one egress address. Users are not asked to sign in to Telegram. Quantivo's entitlement decides who can see the Mani scanner. The Telegram membership belongs to the platform account that reads the channel.

At the later scale, this same worker role moves to a single ingestion task. API tasks keep reading the database and the feed cache. A second Telegram scanner is another adapter configuration and, if it needs its own user session, its own task. It is not another database.

### Q Scanner over Quantivo

Q Scanner is the second scanner, beside Mani's channel. Quantivo publishes the PDL Sweep calls. The same feed worker opens that connection: it GETs Quantivo's PDL Sweep when the feed interval is due and writes the calls into PostgreSQL on this instance. The phone reads the stored calls from the API. It does not call Quantivo, and the worker does not copy Quantivo's database.

On the developer machine the URL is `http://127.0.0.1:8000/api/watchlist/pdl-sweep/live`. On Wave 2 the same path targets the colocated `quantivo-pdl` process (`PDL_SWEEP_URL` / Admin feed URL). Seed creates Q Scanner with that localhost URL. A body that is not a PDL Sweep is saved and skipped. Nothing in this read places an order.

### Pilot capacity

This shape fits a few users, one broker, and a small set of scanners. Leave it when any of these become true:

- The broker or a second broker requires another egress IP.
- A single availability zone is no longer an acceptable outage domain.
- The user count is no longer a handful, or an order is allowed to leave and the API should no longer share this machine with the whitelisted address. The database moves first, or the API moves and this address stays on the gateway.
- API CPU, database connections, or database storage can no longer be satisfied by resizing the instance.
- Webhook or notification volume interferes with interactive requests on the same instance.
- More than one environment (pilot and production) must be live at the same time.

### Release and access

CI builds one container image. An operator deploys that image to the instance and runs migrations against PostgreSQL on the instance before the new process takes traffic. SSH is limited to operator addresses. Logs stay on the instance. Each request already carries a correlation id. Production configuration refuses `dev_mock` and refuses `LIVE_TRADING_ENABLED`.

## Scale production

This is the target once the pilot has a real broker and the user base moves from thousands toward millions. The application remains the modular monolith. What changes is the number of processes, the database topology, and the way broker traffic gets a stable address.

Primary region is Mumbai (`ap-south-1`), close to Indian users, Indian brokers, and Indian SMS routes. A passive standby in Hyderabad (`ap-south-2`) is for disaster recovery. Order intent stays on one writer. Active-active trading across regions is not part of this design.

```mermaid
flowchart TB
  users[Users in India]

  subgraph edge [Edge]
    dns[Route 53]
    waf[CloudFront and WAF]
    alb[Application load balancer]
  end

  subgraph vpc [VPC ap-south-1]
    api[API tasks]
    ingest[Ingestion and notification workers]
    gw[Broker gateway tasks]
    cache[Redis feed cache]
    queues[SQS queues]
    dbw[(Aurora writer)]
    dbr[(Aurora readers)]
  end

  nat[NAT and Elastic IPs]
  brokers[Brokers]
  scanners[Scanner providers]
  push[FCM and APNs]
  sms[DLT-registered SMS]

  users --> dns --> waf --> alb --> api
  api --> cache
  api --> dbw
  api --> dbr
  api --> queues
  ingest --> queues
  ingest --> dbr
  ingest --> scanners
  gw --> queues
  gw --> dbw
  gw --> nat --> brokers
  ingest --> push
  api --> sms
```

### Request path and data path

| Tier | Role |
| --- | --- |
| CloudFront and WAF | Terminate untrusted internet traffic, filter abuse, and cache only public catalogue assets. Authenticated API responses are not cached at the edge |
| Application load balancer | Spreads phone and admin traffic across API tasks in more than one Mumbai availability zone |
| API tasks | Stateless containers of the same monolith. They validate, authorize, calculate quantity, and write order intent to the Aurora writer. They do not call brokers directly |
| Redis | Holds the current signal list per scanner. Every subscriber of a scanner reads the same payload. Per-user quantity is still calculated in the API from that user's risk profile |
| Aurora writer | Orders, entitlements, sessions, and audit. Multi-AZ |
| Aurora readers | Catalogue, signal history, and reporting. Signal statistics and execution statistics stay separate queries |
| SQS | Durable work: ingest a scanner payload, send a notification, reconcile a broker, submit an order to one broker |
| Ingestion workers | Pull scanner webhooks and polls off the API. Hundreds of scanners are hundreds of adapter configurations, with concurrency limits per provider |
| Broker gateway | A small set of tasks per broker. Each set uses one Elastic IP that the broker has whitelisted. An order queue per broker keeps one broker's outage or rate limit off the others |
| SMS | An Indian provider with DLT registration. The API asks it to send an OTP. The provider is not the session store |
| Push | Workers send FCM and APNs after the order or signal transaction commits |

API tasks scale with concurrent readers at the open. Gateway tasks stay few, because their job is a stable source address and a rate limit, not page views. Adding a broker means another gateway deployment, another Elastic IP, and another queue. It does not mean another database or another order service.

### Why the static IP moves

On the Vultr pilot the whitelisted address is the one application instance. At this scale the whitelisted address is a NAT Elastic IP in front of the broker gateway only. API tasks sit in private subnets and can come and go. Scanner polling uses a different egress address from order placement, so a large scanner sync cannot exhaust the broker's view of Quantivo's source IP.

Brokers that whitelist a single Quantivo IP keep working. The address they whitelist changes once, during the move off Vultr, and is then stable.

### Data growth

Append-only tables — audit events, notifications, executions, and position snapshots — are partitioned by month. Hot partitions stay on the writer. Cold partitions move to cheaper storage. User, subscription, and current-signal rows stay on the primary and remain small relative to those logs.

Feed reads hit Redis first. A cache miss reads Aurora and refills Redis. Entitlement is checked in Aurora on each session's signal read; a cached feed is never treated as permission.

### Failure domains

| Failure | Behaviour |
| --- | --- |
| One API task dies | The load balancer stops using it. In-flight requests retry. No broker call was in that task |
| One availability zone fails | API tasks and Aurora's standby continue in the other Mumbai zones |
| Redis fails | The API reads signals from Aurora. Latency rises. Orders continue |
| One broker gateway or broker API fails | That broker's queue backs up and retries. Other brokers keep their own queues. Affected users see an unavailable connection. No order is guessed |
| Mumbai region fails | The Hyderabad standby is promoted from a recent Aurora replica and the Elastic IPs are reattached by a rehearsed runbook. This is a recovery, not continuous trading through the outage |
| Worker falls behind | Interactive reads and new intents still succeed. Notifications and reconciliation lag visibly |

### What this scale shape still is

One codebase. One writer for intent and entitlements. Adapter code inside the workers that need it. The ingestion worker and the broker gateway are process roles of that codebase, deployed separately so their scaling knobs differ. They are not a microservice per scanner or per broker.

## Moving from Vultr to the VPC

The move is a network change, then a data change.

1. Register the new broker Elastic IPs with each broker and keep `139.84.177.175` until the broker confirms the new addresses.
2. Restore the latest database dump into Aurora and rehearse the application against it.
3. Freeze writes, take a final backup, restore the delta, and run the API tasks against Aurora.
4. Shift DNS from the Vultr hostname to the Mumbai load balancer.
5. Watch broker egress from the new Elastic IPs, then release `139.84.177.175` so it cannot keep sending orders.

Orders are not dual-written to both databases during the cut. Two writers would create two intents for one confirmation.
