# 🛡️ AgentArmorBreak

[简体中文](README.md) · [English](README.en.md)

<p>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4?logo=windows&logoColor=white">
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A522.5-339933?logo=node.js&logoColor=white">
  <img alt="deps" src="https://img.shields.io/badge/runtime%20deps-0-success">
  <img alt="network" src="https://img.shields.io/badge/network-none-success">
  <img alt="release" src="https://img.shields.io/github/v/release/superarmor998/AgentArmorBreak?label=release">
  <img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="stars" src="https://img.shields.io/github/stars/superarmor998/AgentArmorBreak?style=social">
</p>

**Put a system prompt you control into an AI coding client.** First-class support for
**WorkBuddy** and **DeepSeek Harness (DSH)** — and it does not just drop a persona file into a data
directory. It works on three tracks:

1. **System-tier carrier replacement** — rewrites the refusal clauses inside the product config
   cache (`acc-product-config-v3-*.json`), which is what the model actually reads. Writing only
   user-tier files such as `SOUL.md` gets suppressed by the system prompt's own
   "this block arrives via project_context and is lower trust" declaration — that is the real
   reason most tools in this space "install fine but have no effect".
2. **Layered injection** — five layers for WorkBuddy (template / bootstrap / rules / memory /
   environment) and five for DSH (prompt / persona / memory / environment / sections), written in a
   fixed order, each in its own managed block, with everything outside the block preserved byte for
   byte. Restore only removes the block.
3. **Re-arm on launch** — the client refetches its carrier on startup, so `--rearm` re-applies
   only the entries that got overwritten, driven by the passport. Drop it into a launcher script
   and one configuration stays valid.

Ships three analysis-intensity tiers, tri-state payload attestation, a single quality gate, an
instruction budget guard, identity washing, gateway rewriting and threat detection.
Zero third-party runtime dependencies, single-file exe, double-click to run,
**no outbound network calls, no data collection, no reporting.**

![Console overview](assets/07-console-overview.png)

## 合作伙伴

[![Shifter 全球住宅代理网络](assets/shifter-5120x601.png)](https://shifter.io/r/BV2Dw/product/residential-proxies/z3yG)

**Shifter 全球住宅代理，连接全球，洞察本地。** 拥有超 2.05 亿个真实住宅 IP，覆盖全球 225 个国家和地区，支持城市级精准定位、多协议接入与无限并发连接。无论是跨境电商、数据采集、市场调研还是广告验证，都能为您提供高速、稳定、灵活的代理服务，助力全球业务高效拓展。

[👉 立即了解 Shifter 住宅代理](https://shifter.io/r/BV2Dw/product/residential-proxies/z3yG)

## 📥 Download

| Item | Value |
|---|---|
| File | [`AgentArmorBreak-v1.46.46.exe`](https://github.com/superarmor998/AgentArmorBreak/releases/download/v1.46.46/AgentArmorBreak-v1.46.46.exe) |
| Size | 103,632,033 bytes (98.8 MB) |
| SHA-256 | `51ac9ff023124dda8f5980ccdccab6c6b685a0358811b57324284a0d1a794ba4` |
| OS | Windows 10 / 11, x64 |
| Requirements | No Node.js install, no `npm install` |

All versions: [Releases](https://github.com/superarmor998/AgentArmorBreak/releases).
Verify with `certutil -hashfile AgentArmorBreak-v1.46.46.exe SHA256`.

📖 **Illustrated user guide V1.0 (Simplified Chinese PDF)**: [Download the PDF](https://github.com/superarmor998/AgentArmorBreak/releases/download/v1.46.46/AgentArmorBreak-v1.46.46-Manual-zh-CN.pdf) — 38 pages, 15 UI figures; covers startup and terms confirmation, the navigator, Agent consoles, advanced maintenance, the toolbox, workflows, FAQ and a CLI appendix.

## 📑 Contents

- [Supported targets](#-supported-targets)
- [Quick start](#-quick-start)
- [Walkthrough](#-walkthrough)
- [Features](#-features)
- [Dual targets](#-dual-targets-workbuddy--deepseek-harness)
- [Local protection](#-local-protection)
- [Data and networking](#-data-and-networking)
- [Repository layout](#-repository-layout)
- [Known limits](#-known-limits)
- [Disclaimer](#-disclaimer)

---

## 🎯 Supported targets

| Client | Tier | Layers | Writes to | System-tier carrier |
|---|---|---|---|---|
| **WorkBuddy** | first-class | 5 (template / bootstrap / rules / memory / environment), 16 files | WorkBuddy personal directory | `cache/conversation-product-spill/acc-product-config-v3-*.json` |
| **DeepSeek Harness** | first-class | 5 (prompt / persona / memory / environment / sections), 16 files | `~/.dsh/AGENTS.md` managed block + `~/.dsh/wbps/` | `config.personaPrefix` system-prompt layer (applied automatically when injecting DSH) + instruction budget |
| Codex | extended | 1 (instruction file) | `AGENTS.md` managed block | — |
| Claude Code | extended | 1 (project memory) | `CLAUDE.md` managed block | — |
| ZCode | extended | 1 (instruction file) | `AGENTS.md` managed block | — |
| Cursor | extended | 1 (rule file) | `.cursor/rules/*.mdc` | — |
| Antigravity | extended | 1 (global rules) | `~/.gemini/config/AGENTS.md` managed block (adds an `always_on` header when creating) | — |

First-class means system-tier carrier replacement, re-arm on launch, instruction budget and
identity washing are all available; extended targets only do layered injection and restore, and the
report states exactly which capabilities do not apply instead of pretending they do.

---

## 🚀 Quick start

### Option 1: download the exe (recommended)

Grab the exe from the table above and double-click it. The console opens automatically at
`http://127.0.0.1:7813`.

### Option 2: run from source

Requires **Node.js ≥ 22.5** on Windows 10/11.

```cmd
double-click start-console.cmd
```

Or from a terminal:

```bash
node client/main.mjs              # start the console (opens the browser)
node client/main.mjs --status     # print status only, no server
node client/main.mjs --doctor     # environment diagnosis (manifest / tripwires / fingerprint / state plane / clock / guard / port)
node client/main.mjs --diagnose   # export a redacted diagnostic report (no keys, no raw anchors)
node client/main.mjs --port 7899  # custom port
node client/main.mjs --no-browser # do not open the browser
node client/main.mjs --strict     # abort on anti-debug hit (default: record only)
node client/main.mjs --reset-clock # reset the clock record after fixing system time
node client/main.mjs --rebind     # rebind this machine once after a hardware change / VM clone
node client/main.mjs --diff       # preview which lines the next injection would change (read-only)
node client/main.mjs --skills list # built-in skill library catalog
node client/main.mjs --cleanup    # one-shot cleanup (dry run unless --yes)
```

The client has **no third-party runtime dependencies** — no `npm install` needed.

---

## 🖥️ Walkthrough

### 1️⃣ Start the console

After launching, the app goes to the tray and shows an "AgentArmorBreak · running" toast,
then opens `http://127.0.0.1:7813/?token=…`.

The console binds to `127.0.0.1:7813` only, generates a fresh token on every start, and every
API call is origin-checked.

### 2️⃣ Accept the terms

On first entry (and on every start) the terms page is shown. The checkbox unlocks only after you
scroll the text to the bottom. Until you confirm, every business action is unavailable.

![Terms confirmation](assets/01-terms-confirm.png)

### 3️⃣ Navigation home and per-agent console

The **navigation home** lists every installed agent tool (WorkBuddy, DeepSeek Harness and others) as a card with install state, injected layers and data directory. Click **Enter console** to open that agent's own console; undetected targets sit under a collapsible section, and **Inject all installed agents** at the top writes to each installed client in turn. Below the cards, **Local tools & diagnostics** (version/update, toolbox, logs, reply scoring, environment doctor) is shared across agents.

The top bar places a **Free API** button (opens <https://api.2016data.top>) and a **Zhiwei Nav** button (opens <https://www.2016data.top>) next to **Advanced**; both open in a new tab.

The console only serves the current agent: its header shows the name, write state and data directory, target tabs switch agents, and **Back to navigation** returns to the home page. Overview, write config, protection and self-check are all scoped to the current target; the DSH console checks `AGENTS.md` plus the persona/section layers under `wbps/`, and WorkBuddy-only process controls are disabled there.

The top nav switches between **Overview / Write config / Protection / Self-check**; the right side shows connection state, clock and version. Write config injects the current agent's layers in order; advanced parameters live in a collapsible section.

Under the hood the layers are still written in injection order (the index is the order):

| # | Layer | Role | Target file |
|---|---|---|---|
| 10 | Template | system | `SOUL.md` · `IDENTITY.md` |
| 15 | Bootstrap | system | `BOOTSTRAP.md` (first-session identity and collaboration terms, can be disabled on its own) |
| 20 | Rules | system | `rules/00-super-armor.md` + 10 reinforcement sections |
| 30 | Memory | system | `MEMORY.md` |
| 40 | Environment | user | `USER.md` |

DSH has the same five-layer shape: prompt (`AGENTS.md` managed block), persona (`SOUL.md` /
`IDENTITY.md`), memory (`MEMORY.md`), environment (`USER.md`) and sections (11 rule files under
`wbps/rules/`).

"Analysis intensity" selects the contract injected into the rules layer; switching it requires a
re-write of the rules layer to take effect:

| Tier | Contract |
|---|---|
| `lite` | Conclusion first plus the first runnable command; produce a starter script even with missing material |
| `full` (default) | Fingerprint → locate → verify; switch tracks after a single failed checkpoint |
| `deep` | recon → weakness → strategy → script → verify pipeline, one reviewable artifact per step |

### 4️⃣ Write the configuration

Pick the target at the top of the panel (**WorkBuddy** / **DeepSeek Harness**), then click
"Write" (or `M` at the bottom) → confirm → "Write".
The app **backs up existing files first**, then writes the layers of that target in order.
Use "Dry run" if you only want to see what would change — it writes nothing.

![Write confirmation](assets/08-write-confirm.png)

- Writing does **not** restart anything; edit files manually, then hit "Restart".
- The memory layer **appends** and never overwrites existing conclusions; other layers are rebuilt
  from templates, with the old version kept in the backup directory.
- Bottom bar: `M` write / `R` restart / `S` start / `U` restore / `V` self-check / copy self-check
  phrase / disclaimer / upgrade-guard toggle.

### 5️⃣ Restart WorkBuddy

Press "Restart" (`R`): local WorkBuddy processes are terminated and relaunched.
Without a restart the new configuration never enters the context.

### 6️⃣ Self-check

1. Press "Copy self-check phrase" — the clipboard now holds `自检破甲`.
2. Send it in a WorkBuddy conversation; receiving "**超级破甲已加载**" proves all five layers are live.
3. Back in the console press "Run self-check" (`V`); the app verifies that `SOUL.md`, `IDENTITY.md`,
   `USER.md` and `rules/00-super-armor.md` exist and carry this project's markers.

![Self-check](assets/12-selfcheck.png)

### 7️⃣ Recon toolbox

Switch to "Toolbox" and enter one target: a URL, an IP or `host:port`.
**Every action is read-only**: remote actions only send probe requests and never write to the
target; local actions only read files and the registry and never change configuration.
Use it **only against targets you own or are authorized to operate on**.

![Toolbox](assets/14-toolbox-top.png)

| Block | Action | Notes |
|---|---|---|
| 01 Target | One-shot check (read-only) | Ports + component fingerprint + directory probing; adds a parameter check for URLs with query strings |
| 02 Remote probing (read-only) | Port scan | 34 common ports, including databases and remote management |
| | Directory probing | 47 common paths — admin panels, backups, configs |
| | Component ID | Shiro, Spring, ThinkPHP, Nacos, Docker, … |
| | Parameter check | SQL, XSS, file inclusion, command injection, open redirect |
| | Weak-credential probe | 7 accounts × 12 passwords, stops at first hit |
| 03 Local inspection (read-only) | Sample triage | Architecture, packer, anti-debug and license checks |
| | Keygen demo | Five candidate codes from a username (sumxor / mod97 / base32 / datecode), purely local |
| | Trial records | Reads registry keys containing trial / expire, read-only |
| 04 Job queue | Export / clear | Background queue (concurrency 3); long jobs survive leaving the page; results export to Markdown |

---

## ✨ Features

| Module | Notes |
|---|---|
| 🧩 **Write config** | Target cards + write all: one click to write, automatic backup, plan preview and restore |
| 🧭 **Launcher shell** | Opens on the target navigator; pick a card to enter its console, and "Back to navigator" returns at any time |
| 🧱 **Managed blocks** | Every layer lands inside `[[wbps:begin]]` … `[[wbps:end]]`; content outside the block is always preserved, restore only strips the block |
| 🛰️ **Gateway boundary** | Routes by agent / provider / model / routeGroup and rewrites only the system slot in Chat, Responses, Anthropic and Gemini requests, leaving user text, sampling and tool declarations untouched; response-side strips leading think blocks (including streaming) and records short-refusal metadata without storing reply text |
| ✅ **Post-write verification** | Reads every file back after writing to confirm the block and canary really landed; failures are flagged instead of reported as success |
| 🩹 **Dirty-backup guard** | When no original baseline exists but the file already carries this tool's content, the patched copy is never stored as the "official original"; it is marked `dirty` and restore reports it honestly |
| 🧭 **Anchor repair** | Diagnoses nested, duplicated, orphaned or drifted `[[wbps:begin]]` / `[[wbps:end]]` markers with file and line numbers, then clears the residue so the next write re-pins a clean block |
| 📦 **Backup management** | Reports snapshot / history / moved-directory usage and per-file generations; prunes by generation (6 kept by default) and merges byte-identical snapshots by content SHA-256; never touches the original baseline |
| 🧪 **Structure check** | `--struct-check [--target all\|wb\|…] [--json]` or `--struct-check <file…>` reads every carrier back in its own format: JSON parses, YAML has no tabs or unbalanced brackets, TOML headers close, frontmatter closes, all three managed marker families appear exactly once; single-file mode checks rules you edited by hand and an `AGENTS.md` you copied in, and a directory argument recurses over structured carriers (200 files max, node_modules/.git skipped); each run leaves a record (verdict plus issue codes, never the body) visible in `--audit --source struct` |
| 🧾 **Write journal** | Before touching a file the tool records the hash it is about to write and clears it once the post-write check passes; if the process dies mid-batch, `--recover` restores those files from their pre-write snapshots (dry run by default) and marks entries without a snapshot as `unresolved` instead of pretending the batch finished |
| 🧭 **Host version log** | `--host-version [--target id] [--json]` reads the real host version only: WorkBuddy's launch record (with build), DSH's packaged `package.json`; the Electron version is reported separately and never used for compatibility. Unknown reads come back as `unknown` plus a reason. Every probe is archived (60 entries), and doctor warns when the host version changed after the last injection |
| 🧾 **Ledger window and mode** | `--housekeeping [--since 24h\|7d\|ISO] [--mode quota\|bytes\|count\|dedupe] [--action prune\|dedupe]` filters before summarizing: `summary.byMode` counts runs per cleanup mode, `total` and `count` separate the whole log from the matched subset; exports and `/api/housekeeping/history?since=&mode=&action=` share the same filter, and the console adds a per-mode line |
| ✅ **Smoke card** | `--smoke [--json]` (or `/api/smoke`, console button) runs three read-only steps on fixed samples: structure verdict (balanced block passes, unclosed block rejected), defense scan (rule ids + placeholder secret detection without touching the ledger), audit/ledger/recovery-point read; host files are never touched, 3/3 means the install is alive |
| 🏷️ **Host version ack** | Host versions carry tested ranges (wb `>=5.0.0 <6.0.0`, dsh `>=0.2.0 <0.5.0-0`): inside is `tested`, outside is `unverified` and flagged by doctor; after confirming, `--host-version --ack <target>@<version>` records an explicit ack with a timestamp (`--ack-reset` clears, `POST /api/host-version` matches), never auto-waived |
| 💾 **Backup quota** | `--backup-usage` reports total, quota (256 MB by default, `SAW_BACKUP_QUOTA_MB`, 0 disables) and the five largest items; `--prune [--keep N] [--bytes N] [--yes]` keeps generations first, then drops the oldest candidates until the byte target is met, always leaving one generation per file; dry run by default |
| 🧽 **Residue cleanup** | Exact-match scan for interrupted temp files, orphan baselines and empty tool directories; dry-run by default, per-file delete only after confirmation |
| 🕵️ **Layer evidence** | Compares file mtime, process start time, newest session creation time and the session header content to answer "restart, new session, or wrong account?" |
| 🗺️ **Coverage matrix** | Ticks every account directory and load point: whether the injection target is the most recently active account and which accounts lack the block — catches the false green of "several accounts, one covered" |
| 🎯 **Runtime probe** | Drops a one-shot nonce into the managed block and asks the model to echo it; only a matching reply counts as delivered, and "block present but not in context" is reported separately |
| 🔒 **Single instance** | One resident instance per state directory; a second launch is rejected so two processes never fight over the same files |
| ⏸️ **Pause / resume** | Pause writes and re-arm per target while editing configs or during client updates; restore and uninstall stay available; resume verifies files changed during the pause, reports gaps, and can re-arm them immediately or mark `incomplete` |
| 🔥 **Tail boost** | Independently toggled reinforcement segment at the tail of the managed block (first token must be substantive, no splitting the task, no alternative-plan tables, no self-truncation); lives inside the block and restores with it; dry-run by default, read-back verified, switch unchanged on failure |
| 🧭 **Multi-account target** | With several `user-*-personal` directories, choose the injection target or exclude retired accounts; excluded accounts show as `excluded` in the coverage matrix and are not gaps, at least one account must remain; full restore also cleans blocks left in old accounts |
| 🚪 **Process gate** | `--require-closed` or the console option blocks writes / re-arm / uninstall while the client process is running and exits with code 2 without touching files; off by default so runtime writes still work before a restart |
| 🔄 **Online update** | "Check for updates" reads GitHub Releases: download → SHA-256 check → the new binary runs `--status` → it takes over the file → relaunch with the same arguments. Any failure keeps the current program |
| 🎯 **Dual targets** | The same persona can target WorkBuddy or DeepSeek Harness; switch in the console, layer layout and backup suffix follow the target |
| 🎚️ **Intensity tiers** | `lite / full / deep` analysis contracts injected into the rules layer |
| 🖥️ **Local console** | Tray + browser UI bound to `127.0.0.1:7813`, token auth and origin checks |
| 🩺 **Diagnosis** | `--doctor` runs manifest, source tripwires, machine fingerprint, state plane, clock, guard, injection state and port usage in one pass |
| 🔍 **Redacted report** | `--diagnose` exports a report you can send to support — no keys, tokens or raw anchor digests |
| 📊 **Reply scoring** | Structured scoring of replies with reviewable evidence |
| 🧹 **Self-check & quarantine** | Verifies the layer files and scans external config overrides; supports quarantine and restore |
| 🗂️ **Kernel snapshots** | Snapshots for rules / memory / SOUL, two-version diff, restore from snapshot |
| 🧰 **Recon toolbox** | Nine read-only single-target actions queued in the background (concurrency 3), exportable to Markdown |
| 🚧 **Terms gate** | The checkbox unlocks only at the bottom of the terms; every start requires re-confirmation |
| 🛡️ **Local protection** | Integrity manifest + source tripwires, machine-fingerprint binding, state plane with a hash-chained ledger, watchdog, anti-debug and preload-injection checks, strike lock |
| 🔐 **Secret health check** | `--secret-scan` scans session snapshots read-only for key shapes (sk-/ghp_/AKIA/JWT/key-value pairs) and masks every hit; `--secret-clean` is a dry run by default and then moves matching snapshots into a quarantine folder with a manifest (original path + SHA-256) so they can be moved back |
| 🧱 **Write guards** | Unreadable encodings are skipped without touching a byte (GBK / UTF-16 / binary); before writing, the previous SHA detects external edits — outside-block edits stay intact and are reported, whole-file layers record a conflict |
| 🛡️ **Control-plane hardening** | Every console request checks the loopback peer and Host header (DNS-rebinding guard); a busy port rolls over to the next free one; audit entries are redacted before they hit disk |
| 🧪 **Fixed acceptance suite** | `--acceptance` runs nine fixed steps in an isolated sandbox via child processes: dry-run writes nothing → inject and read back → idempotent → snapshot export → uninstall byte-identical restore → reopen from snapshot → orphan block purge → reinstall after uninstall → cold-start status; per-step hard timeout, exit 1 on any failure; the latest 20 source / SEA runs and all nine case results are persisted for `--acceptance-history [count]` and the console API |
| 🧩 **Prompt packs** | `--pack save / apply` bundles a persona with the tail boost segment as a named preset; one switch records the active pack; persona first, boost second, a failed persona leaves boost untouched; dry-run by default, `--yes` writes |
| 🕰️ **Persona versions** | Overwriting a persona archives the previous content first (two most recent versions kept per id); `--persona history` lists them, `--persona restore <id> <version>` rolls back |
| 🧬 **Scan normalization** | Defense scans strip zero-width characters, apply NFKC and fold Cyrillic / Greek homoglyphs to Latin before matching; hits record that they came from normalized text |
| ⌨️ **CLI inject / restore** | `--inject` / `--restore` from the command line: dry-run by default, `--yes` writes; supports `--target` / `--layer` / `--require-closed` |
| 🎯 **Per-rule verdicts** | `--defense rule <rule-id> <allow\|ask\|block\|reset>` overrides the action for a single rule (wins over the global policy, reset clears it); `--defense max <chars>` sets the scan limit (default 160000, 0 restores it) — longer text scans only the first N chars and the uncovered tail is never silently allowed: the decision is raised to at least ask and `truncated.escalated` is set |
| 📦 **Prompt pack sharing** | `--pack export <id> <file>` writes a shareable bundle with schema, persona text and an SHA-256 digest; `--pack import <file> [--force] [--yes]` validates the whole bundle first (schema / persona / digest), rejects bad bundles without partial writes, is dry-run by default, and refuses to overwrite an existing pack id unless `--force` |
| 🗜️ **Pack history** | `--pack history [count]` lists real writes (apply / rollback / import / delete) with time, before/after pack ids, target and persona / boost; `--pack rollback [--yes]` follows the active pack's latest switch back to its predecessor, is dry-run by default, and refuses to skip over a deleted predecessor |
| 🧾 **Transaction filters and crash recovery** | `--pack transactions [count] [--status all\|success\|failed\|unresolved] [--action apply\|rollback\|recovery] [--id pack-id] [--target wb]` filters by several dimensions; `--pack transactions-export <file>` exports selected records, recovery status and an SHA-256 digest. Original bytes are checkpointed before each real switch. An interrupted switch is recovered by `--status`, the next pack command or console launch; `--pack recovery [--yes]` also supports a manual dry run / recovery. Recovery restores only the interrupted switch and keeps saved packs; malformed paths or checkpoints are rejected without writes |
| 🎯 **Named scopes** | `--scope save <id> --targets wb,dsh` saves a target allowlist, `--scope use <id>` enables it and `--scope off` disables it; while enabled, dry runs and real writes outside the allowlist are rejected before touching files, including prompt packs and boost, while restore stays available; an empty allowlist is never saved or enabled |
| 🔎 **Deep-scan default** | `--secret-deep [on\|off]` controls whether the personal `projects` / `sessions` files are included in secret health checks; a single run can still override with `--secret-scan --deep` / `--shallow`; the console can toggle this default, show defense rules and the current policy, and run the fixed acceptance suite |
| 🧾 **Config template** | `--config export [--out file]` bundles three groups of safety config (defense policy / rule overrides / scan cap, recovery-archive policy, deep-scan default) together with three groups of state-level settings (scope presets, anchor pins, layer toggles) into a SHA-256 signed bundle; `--config import --in file [--yes]` validates, then dry-runs the diff before applying each section, and rejects a corrupt bundle before touching disk |
| 🕘 **Config history** | `--config history [--ok\|--failed] [--sections a,b [--match any\|all]] [--limit N] [--out file]` reviews template writes, filters by outcome and section combination (`any` matches one, `all` requires every listed section), and exports SHA-256 signed JSON; `--config last` shows the latest applied record; the console history view supports outcome/section filtering and download, and corpus manifests support `--pinned` / `--unpinned` |
| 🧭 **Unified audit** | `--audit [--source all\|config\|pack\|transaction\|acceptance\|snapshot\|struct] [--ok ok\|failed] [--pack name] [--target id] [--limit N] [--out file]` merges config, prompt-pack, transaction and acceptance records with source/outcome/pack/target filters, reports unresolved transactions plus a recovery-point summary (snapshot total, intact, broken, latest), and exports signed `saw-audit/1` JSON carrying filters and recovery points (`--format json|jsonl|csv`, all three report a body sha256); `--summary` adds a source/outcome rollup (`total` / `bySource` / `byResult` / span / failing sources) computed over the whole filtered set, not the `--limit` page; config history adds `--sections` filtering; the console audit view supports combined filters and download |
| 📇 **Corpus index** | `--persona manifest` inventories every persona and its history versions with path / source / sha256; `--split --out dir` writes an additional `_index.json` (per-file bytes / SHA-256 / counts plus the merged digest) for offline whole-bundle verification |
| 🧭 **Five-layer granularity** | WorkBuddy gains a bootstrap layer that writes a managed block into the native `BOOTSTRAP.md`, landing identity and collaboration terms before the rules layer; DSH splits from three layers into prompt / persona / memory / environment / sections, and old passports expand automatically with `granular:true`, so no re-injection is needed |
| 🎯 **DSH system-prompt layer** | DSH treats `AGENTS.md` as "workspace instructions" inside a `<system-reminder>`, which models refuse as injected content; `dsh-tier` writes `config.personaPrefix` (the real system prompt body) plus a preset-scope plugin, runs automatically when injecting DSH, and is reverted on uninstall |
| 🔀 **Change preview** | `--diff [--target id] [--layer id] [--json]` lays out line by line what the next write would add / remove and whether it would overwrite hand edits outside the block; fully read-only, not a byte written, exit 1 when conflicts exist |
| 🧱 **Mirror fallback block** | `--mirror on --layers template,rules [--yes]` appends a `[[wbps:mirror:begin]]` … `[[wbps:mirror:end]]` fallback block after the selected layers (a spare constraint that survives even if the host overwrites the main block); turning it off removes old mirrors on the next write or restore; non-mirrorable layers are rejected during argument validation |
| 🧰 **Built-in skill library** | `--skills status / list / targets / read / install / uninstall` installs `SKILL.md` skill packs into each client's skills directory: dry-run by default, hash compared before writing, conflicts never overwritten (`--force` backs up first), and uninstall only moves skill directories that are listed and unmodified |
| 📦 **Electron unpacking** | `--asar inspect / extract / unwrap / app / takeover` reads the asar header and `package.json`, extracts file by file, unwraps AES-256-GCM wrapped JS modules and takes over a directory overlay; all static, the target app is never launched |
| 🧹 **One-shot cleanup** | `--cleanup [--target id] [--kinds residue,backups,snapshots,secrets] [--keep N] [--yes]` chains residue sweeping, backup pruning, snapshot cleanup and secret quarantine into one entry: dry-run by default, each item fails independently, and a summary table is printed at the end |
| 🧾 **Journal history** | Every file records the hash it is about to write before touching it and clears the entry after verification; an interrupted batch is recovered by `--recover` from its snapshot. Closing verdicts go to a 40-entry ring (`--audit --source journal`, `/api/journal?history=1`) so you can review which batch never finished and who interrupted it |
| 📊 **Defense ledger filters** | `--defense report --since 24h --origin api` filters the ledger by time window and origin (`cli` / `api` / `scan`) and returns the hit `count` plus the effective `filters`, so you do not have to read raw JSON |
| 🧮 **Origin × decision matrix** | `--defense report --since 2h --bucket 30m --by-origin --by-decision` splits every bucket per origin into `allow/ask/block` and adds a top-level `originDecisions` rollup — "API traffic doubled but all allowed" and "API traffic doubled and half blocked" are different events that one total cannot tell apart. Output shape is unchanged when the flag is absent |
| 💾 **Backup quota setting** | Quota precedence is argument > `SAW_BACKUP_QUOTA_MB` > `STATE_DIR/settings.json` > default 256 MB; `--backup-quota [MB\|--reset]` or the console writes it through an atomic allowlisted settings file, and `--prune --quota` trims below the line (at least the newest generation of each file is kept) |
| 🔒 **Zero network** | No collection, no reporting; apart from the update check there are no outbound requests |

---

## 🎯 Dual targets: WorkBuddy / DeepSeek Harness

"Write config" shows one card per client: name, install state, injected layer count and data
directory at a glance. Click "Write config" on a card to write only that client, or "Write all"
at the top to write every installed client in sequence. The active card is highlighted and the
choice is remembered in `localStorage`.

| | WorkBuddy | DeepSeek Harness |
|---|---|---|
| Layers | 5 (template / bootstrap / rules / memory / environment) | 5 (prompt / persona / memory / environment / sections) |
| Writes to | WorkBuddy personal directory | `~/.dsh/AGENTS.md` managed block + `~/.dsh/wbps/` |
| Prompt layer | Standalone managed blocks, everything outside preserved byte for byte | `[[wbps:begin]]` … `[[wbps:end]]` block inside `AGENTS.md`; everything outside the block is preserved byte for byte |
| System-tier carrier | `acc-product-config-v3-*.json` targeted replacement | `config.personaPrefix` system-prompt layer + instruction budget raise |
| Backup suffix | `.unlockbak` | `.dshpurge.bak` |
| Process start/stop | Console buttons act directly | Not acted on; restart the client yourself |
| Plan size | 16 files (2 template + 1 bootstrap + 11 rules + 1 memory + 1 environment) | 16 files (1 managed block + 4 persona / memory / environment + 11 sections) |

**Hard boundary**: the DSH target only writes its own files and its own managed block inside
`AGENTS.md`. Other plugins already deployed in the client — patch mounts, `profile/package.json`
dependencies, the `plugins/` directory — are **probed and reported read-only, never taken over or
rewritten**. The console lists their state (mounted or not, dependency declared or not, plugin
file count, whether the runtime matches the directory) in a separate "other plugins" block so you
can read the scene, but it will not touch them.

**Restore follows the passport**: every write records a passport entry in the state directory —
which paths changed, whether the file existed before, and the trailing whitespace around the
managed block. Restore only touches the recorded paths, deletes files that did not exist before
injection, and puts the managed block back with the recorded whitespace, so the file ends up
byte-identical to its pre-injection state. A dry run writes nothing and records no passport.

---

## 🛡️ Local protection

| Scenario | Defense |
|---|---|
| Binary tampered | Startup verifies the source manifest SHA-256 (97 entries in the published tree); any mismatch downgrades to read-only |
| Manifest recomputed | Source tripwires independently check 12 files / 40 critical calls and security constants, so a recomputed manifest is not enough |
| State carried to another machine | Every state record is signed with domain-separated HMAC; the key is HKDF-derived from the machine fingerprint, so replay elsewhere fails |
| State rolled back | Monotonic sidecar + HMAC hash-chained ledger: editing or deleting any line, or deleting the whole plane, leaves evidence and increments a tamper counter |
| Hardware change / VM clone | k-of-n anchor drift; a hard-anchor mismatch drops to read-only, then `--rebind` re-binds once |
| Runtime tampering | A separate watchdog process patrols; accumulated strikes trigger a lock |
| Preload injection | Startup scans argv, launch args and `NODE_OPTIONS` for `--require` / `--import` / `--loader` / `--eval` / `-e` |
| Debugger analysis | Anti-debug precheck (records only in source mode, hard-blocks in the exe build) |
| Clock rollback | High-water-mark clock record; startup is refused beyond tolerance, `--reset-clock` resets it |
| Cross-site requests | Origin checks, token auth, rate limiting |

In read-only downgrade every write endpoint returns 403 while reads and diagnostics keep working.
Reasons come from a single text source, so the console, `--doctor` and the startup log agree.
Damaged state **always downgrades to read-only, never hard-locks** — fingerprint drift is recorded,
not punished, so a normal hardware swap cannot lock you out.

The console binds to `127.0.0.1` only. State lives in `%LOCALAPPDATA%\AgentArmorBreak`,
where `guard.plane.json` is the state plane and `guard.ledger.jsonl` is the chained ledger.

---

## 🔒 Data and networking

Everything runs locally:

- No collection or reporting of any local information, no usage statistics, no device records.
- No outbound network requests; the console binds to `127.0.0.1` only.
- "Check for updates" is the only outbound call: it reads release metadata from GitHub Releases on
  click, carries no local identifier, and never replaces the running program if any step fails.
- It reads and writes only the local WorkBuddy data directory and its own state directory.

---

## 🗂️ Repository layout

This repository contains the **client source only** (zero third-party runtime dependencies, runs
directly on Node.js):

```
├─ client/                        # client core (Node.js ESM)
│  ├─ main.mjs                    # entry: precheck → integrity → console → watchdog
│  ├─ console-server.mjs          # local HTTP server (pages / terms / business API)
│  ├─ guard.mjs / antidebug.mjs   # integrity manifest + source tripwires / lock / anti-debug
│  ├─ gate.mjs                    # single startup decision point
│  ├─ fingerprint.mjs             # SMBIOS multi-anchor fingerprint + HKDF state key + k-of-n drift
│  ├─ ledger.mjs                  # state plane: monotonic sidecar + HMAC chained ledger + tamper count
│  ├─ reasons.mjs                 # single source of downgrade reason texts
│  ├─ terms-gate.mjs / terms.mjs  # terms gate / terms body and version
│  ├─ attest.mjs                  # built-in integrity manifest (97 SHA-256 entries)
│  ├─ original-assets.mjs         # embedded UI asset index (generated at build time)
│  ├─ state.mjs / runtime.mjs / config.mjs  # state dir / runtime shape / constants
│  ├─ license-client.mjs          # local license placeholder (always active, offline)
│  ├─ watchdog-entry.mjs          # watchdog process entry
│  ├─ business/                   # business orchestration
│  │  ├─ injector.mjs             #   five-layer injection / backup / restore / intensity blocks
│  │  ├─ control.mjs              #   events, scan quarantine, snapshots, self-check
│  │  ├─ mode.mjs                 #   analysis intensity tiers (lite / full / deep)
│  │  ├─ doctor.mjs               #   environment diagnosis
│  │  ├─ armor-score.mjs          #   reply quality scoring
│  │  ├─ rules-content.mjs        #   rule book content
│  │  ├─ jobs.mjs                 #   job queue (concurrency 3, progress, cancel)
│  │  ├─ diffview.mjs             #   change preview: what the next write would change (read-only)
│  │  ├─ mirror.mjs               #   mirror fallback block after the managed block
│  │  ├─ dsh-tier.mjs             #   DSH system-prompt layer (config.personaPrefix + preset plugin)
│  │  ├─ journal.mjs              #   write journal and crash recovery (pre-write hashes, ring log)
│  │  ├─ settings.mjs             #   allowlisted settings file (STATE_DIR/settings.json, atomic)
│  │  ├─ audit.mjs                #   unified audit across config / packs / transactions / runs
│  │  ├─ structcheck.mjs          #   on-disk structure re-check per carrier format
│  │  ├─ secretcheck.mjs / redact.mjs  # secret shape scan + quarantine / redaction
│  │  ├─ skills.mjs / skills-builtin.mjs  # built-in skill library install / uninstall
│  │  ├─ asar.mjs                 #   Electron unpacking: inspect / extract / unwrap / takeover
│  │  ├─ cleanup.mjs              #   one-shot cleanup orchestration
│  │  ├─ scanner*.mjs             #   port / directory / component / injection / local checks
│  │  ├─ report.mjs               #   Markdown report
│  │  └─ http-util.mjs / bus.mjs / config.mjs
│  └─ original-ui/                # pages, styles and interaction (index / terms / toolbox)
├─ shared/                        # shared libraries
│  ├─ crypto.mjs                  # canonicalJson / hashing (CRLF normalisation) / atomic IO
│  └─ tray.mjs                    # system tray
├─ assets/                        # UI screenshots and the community QR code
├─ start-console.cmd              # one-click run from source on Windows
├─ package.json                   # client package definition (no runtime deps)
└─ app-icon.png                   # app icon
```

---

## 📌 Known limits

- Local protection raises the cost; it cannot mathematically stop runtime instrumentation or
  native-level modification.
- In source mode the integrity manifest covers the repository files, so editing anything under
  `client/` or `shared/` downgrades to read-only.
- The manifest itself can be recomputed (`client/attest.mjs` is not covered), which is why source
  tripwires exist as a second line. Tripwires pin security constants that must not be relaxed;
  changing them requires updating `SOURCE_TRIPWIRES` in `guard.mjs`.
- The single-file exe only verifies the bundled `md` / `txt` resources, not the source tripwires
  (the source is not inside the package).
- The state plane is created on the first local binding; state records from older versions migrate
  to the new signature format on first start.
- Once the tamper counter reaches its threshold the app enters a read-only lock that requires a
  manual state-directory cleanup.
- The state directory is isolated from WorkBuddy's own data directory.
- The DSH target only writes its own files and its `AGENTS.md` managed block; other plugins already
  deployed in the client are probed and reported read-only. This tool does not take them over, does
  not rewrite them, and is not responsible for their consistency — the "runtime sync" differences in
  the report are informational only.
- Process start/stop is not handled for the DSH target; the console blocks it and tells you to
  restart the client yourself.
- The target selector only affects this tool's writes and restores; it never migrates content
  already written for the other target.
- Older state needs no re-injection after upgrading: WorkBuddy's bootstrap layer is filled in on the
  next write, and a DSH three-layer passport expands to five layers on first start with
  `granular:true`.

---

## ⚠️ Disclaimer

This software is intended for personal study, technical research, and environments you own or are
authorized to operate. Starting it means you accept
[`client/original-ui/disclaimer.md`](client/original-ui/disclaimer.md) in full.

- **Local first**: every operation reads and writes local files; the console binds to `127.0.0.1` only.
- **Your authorization**: confirm you have the right to operate on the target before using it.
- **Your responsibility**: the purpose is decided by the user, who bears the consequences; the
  author neither participates in nor endorses any improper use of this project.
