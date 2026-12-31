# atlasbot

A Discord bot that delivers Japanese disaster information — earthquakes,
Earthquake Early Warnings (EEW), tsunamis, weather warnings, and more —
from [ATLAS](https://github.com/atlas-earth-signal/atlas)
to Discord channels.

[日本語](README.md) | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![CI](https://github.com/atlas-earth-signal/atlasbot/actions/workflows/ci.yml/badge.svg)](https://github.com/atlas-earth-signal/atlasbot/actions/workflows/ci.yml)

| Item | Detail |
|---|---|
| Version | v1.0.0 |
| Implementation | TypeScript / discord.js v14 / Node.js 22 or later |

## Overview

atlasbot subscribes to the normalized event stream of an ATLAS hub and
posts notifications to Discord channels that opted in. The bot talks to
ATLAS only: live events arrive over SSE (`/v1/stream`), gaps after a
reconnect are backfilled over REST with `since=`, and the master data
used for map rendering (intensity stations, tsunami zones, coastlines,
and more) is fetched from the hub's `/v1/master/*` endpoints. The bot
never connects to P2P or Wolfx feeds directly.

The design — message formats, notation rules, subscription model,
and storage format — is documented in [DESIGN.md](DESIGN.md)
(in Japanese).

## Features

- **28 event kinds** (the ATLAS hub provides 34 in total; the other
  6 are hub-only): quake, EEW, tsunami, weather warnings,
  typhoon, flood, sediment disaster, tornado, record-breaking
  short-duration heavy rain, linear rain band, volcano, river, dam,
  heatstroke alerts, evacuation information, quake advisories,
  weather information, power outage information, telecom
  outage information, road closure information, lightning
  activity, hazard risk distribution, disaster damage
  reports, marine warnings, marine forecasts, long-range
  outlooks, tide observations, and traffic volume anomalies. Each kind declares a subscription default: kinds are on
  by default for channels that never configured them, except
  lightning activity, hazard risk distribution, disaster
  damage reports, marine warnings, marine forecasts,
  long-range outlooks, tide observations, and traffic volume anomalies, which are off by default and only delivered
  to channels that explicitly enable it
- **Report-style map images** (1280×720) for all 21 kinds — quakes,
  EEW, tsunamis, volcanoes, weather warnings, tornado advisories,
  record-breaking short-duration heavy rain, linear rain bands,
  heatstroke alerts, flood forecasts, typhoons, river observations,
  dam observations, sediment disaster alerts, evacuation
  information, lightning activity, hazard risk distribution,
  marine warnings, marine forecasts, tide observations, and traffic volume anomalies — whenever the affected area
  or coordinates can be
  determined; rendered with @napi-rs/canvas and bundled fonts;
  coordinates are never altered, only marker placement is adjusted
- **Per-channel subscriptions** with per-kind on/off switches and a
  minimum intensity filter for quakes
- **Stale-quake guard**: quakes first seen 60+ minutes after occurrence
  are recorded silently and only re-notified when a correction raises
  the maximum intensity
- **Daily quake summary** for the previous day, posted at 07:00 JST
- **Master data served by the hub** — no dataset files bundled with
  the bot
- **ATLAS Global (English profile)** — an English,
  worldwide-earthquakes-only profile in the same codebase. It runs
  as its own Discord application with its own ATLAS token and
  subscription file, and is started with its own env file:
  `npm run start:global` (reads `.env.global`). A third profile,
  dedicated (dedicated-guild Japanese), runs via
  `npm run start:dedicated` with `.env.dedicated` and a required
  `ATLASBOT_GUILD_ID`. All three instances share one codebase; only
  env files and entrypoints differ. Global code lives under
  `src/discord/global/` and `src/domain/global/`.

## Commands

| Command | Description | Notes |
|---|---|---|
| `/subscribe` | Toggle notifications per kind in this channel | One subcommand per kind (all 28 kinds), grouped by category (`earthquake` / `tsunami` / `weather` / `water` / `infrastructure`); the quake subcommand also takes the minimum intensity. `/subscribe list` shows the current per-kind state; `/subscribe mention` configures an opt-in role mention for major alerts (EEW warnings, intensity 5- or above, tsunami warnings), and `/subscribe alert-video` toggles the alert-tone video follow-up. Command and subcommand group names are English; descriptions and replies are in Japanese, and all replies are ephemeral (visible only to the invoker). Requires the Manage Channel permission |
| `/unsubscribe` | Stop notifications in this channel | The command name is English; the description and replies are in Japanese, and replies are ephemeral (visible only to the invoker). Requires the Manage Channel permission |
| `/status` | Show the ATLAS connection state and this channel's subscription | Includes the counts of 12 master datasets (a fixed subset of the 67 datasets the hub serves; the index is re-fetched at invocation) |
| `/quake` | Show the latest earthquake information | Fetched from the ATLAS REST API |
| `/forecast` | Compare weather forecasts from multiple sources (JMA official, ECMWF, GFS, and the JMA model) for a prefectural capital, today and tomorrow | Fetched directly from the JMA forecast JSON and Open-Meteo (not via ATLAS); Japanese profile only |
| `/monitor` | Show ATLAS status (version, EEW delivery, ingest paths, retained counts) and bot status | |
| `/stats` | Show quake statistics for the retention window (up to 72 hours) | Counts, maximum intensity, per-intensity counts |
| `/test` | Post sample notifications to this channel (display check) | Kind: any of the 28 kinds / all (30 posts for all). Requires the Manage Channel permission. Samples are fictional and clearly marked as tests |
| `/help` | Show usage | |

## Requirements

- Node.js 22 or later
- A Discord application with a bot user
- A running [ATLAS hub](https://github.com/atlas-earth-signal/atlas)
  and a client token for it

## Setup

```bash
npm ci
cp .env.example .env   # fill in your tokens; set ATLASBOT_DELIVERY_ENABLED=1 to actually deliver
npm run build
npm run deploy         # optional: register the slash commands without starting the bot (startup registers them too)
npm start
```

Invite the bot to your server with the `bot` and `applications.commands`
scopes (permissions value `117760` covers what the bot needs).

### Intents and permissions

All three profiles request only the non-privileged `Guilds` gateway
intent; no privileged intents (members, presences, message content)
are needed. The bot needs permission to view channels, send messages,
embed links, and attach files (map images) in the channels it posts
to. Notification delivery is off by default (dry-run): nothing is
posted until `ATLASBOT_DELIVERY_ENABLED=1` is set explicitly.

## Configuration

| Variable | Required | Description |
|---|---|---|
| `DISCORD_TOKEN` | Yes | The Discord bot token |
| `DISCORD_CLIENT_ID` | No | The Discord application client ID. Only needed for guild registration (when `DISCORD_GUILD_ID` is set); otherwise the ID is resolved from the token at registration time |
| `DISCORD_GUILD_ID` | No | Guild ID for instant command registration during development. Omit for global registration |
| `ATLAS_BASE_URL` | No | Base URL of your ATLAS hub. Defaults to `http://localhost:8730` |
| `ATLAS_TOKEN` | Yes | A client token for the ATLAS hub |
| `SUBSCRIPTIONS_FILE` | No | Where the subscription store is saved. Defaults to `data/subscriptions.json` |
| `ATLASBOT_PROFILE` | No | Instance profile: `ja` / `global` / `dedicated` (default `ja`) |
| `ATLASBOT_GUILD_ID` | dedicated only | Dedicated-guild ID for the dedicated profile (required there) |
| `ATLASBOT_DELIVERY_ENABLED` | No | Explicit opt-in for notification delivery. Unset means dry-run (sends are only logged) |
| `ATLASBOT_DRY_RUN` | No | `1` forces dry-run even when delivery is enabled |
| `LOG_LEVEL` | No | `debug` / `info` / `warn` / `error` (default `info`) |
| `ATLASBOT_ASSETS_DIR` | No | Override for the map-assets directory (see [docs/assets.md](docs/assets.md)) |
| `ATLASBOT_ALERT_VIDEO_ENABLED` | No | Explicit opt-in for the alert-tone video follow-up on major alerts (default off; requires ffmpeg) |
| `ATLASBOT_FFMPEG_PATH` | No | Override for the ffmpeg executable path |

Real tokens live only in `.env`, which is git-ignored. Never commit them.

## Development

See [CONTRIBUTING.en.md](CONTRIBUTING.en.md) for the workflow (issue first,
then branch, PR, and rebase merge), the commit message convention, and
the release procedure. The design is documented in
[DESIGN.md](DESIGN.md) (in Japanese), and changes are listed in
[CHANGELOG.md](CHANGELOG.md) (in Japanese).

## License

MIT — see [LICENSE](LICENSE).

Full attribution for every data source used by the self-drawn maps
(world overview, regional overviews, and the simple administrative
map) is listed in [CREDITS.md](CREDITS.md).

Map fonts and base-map datasets are not bundled with the
repository: the fonts are redistributable under the OFL but total
tens of megabytes, and the base-map datasets are converted
artifacts whose generation pipeline is not part of this
repository, so they cannot be regenerated or verified here.
They are placed separately instead; see
[docs/assets.md](docs/assets.md) for the bundling decision, how
to obtain and place them, and the fallback rendering used when
they are absent (asset-dependent tests then skip with a reason). The fonts (BIZ UDPGothic primary, Noto Sans JP fallback,
Noto Sans TC second fallback) are licensed under the SIL Open Font
License 1.1.
Report-map base layers are drawn in-house from boundary data (the
simple administrative map renderer); no external map tiles are
fetched at runtime.

Alert contents originate from public sources such as the Japan
Meteorological Agency; redistributed telegrams are marked as edited
telegrams (編集電文) in accordance with the source terms.
