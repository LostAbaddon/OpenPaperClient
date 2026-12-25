# OpenPaper

**An open platform for sharing papers** — papers, ratings and comments are published by their publishers into their own Git repositories, and anyone can subscribe to those repositories to read, verify and evaluate them under one open protocol.

| Item | Value |
| --- | --- |
| Author | LostAbaddon |
| App version | 1.1.0 |
| Protocol | OpenPaperProtocol (OPP) 1.0.0 |
| Platforms | macOS · Windows · Android · iOS · Web |

[中文](README.md) | English

**Protocol**: OpenPaper is a client implementation of [OpenPaperProtocol (OPP) 1.0.0](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md) — the formats, signature rules and aggregation rules for the files under `.opp/` are defined by that protocol, and this app reads, verifies, subscribes and sorts accordingly. For an overview, see the [README of the OpenPaperProtocol repository](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/README.md).

## What's new in 1.1.0

**1.1.0 strengthens paper search**: the feed's search box is upgraded from a whole-input keyword substring match to search formulas — narrow by field and by publication time, and combine conditions with and / or / not.

- **Base terms**: `xxx` and `(xxx)` are a bare keyword searched in title, abstract, authors and categories (case-insensitive; a phrase such as `(Lost Abaddon)` matches as a whole); `T(xxx)` searches only the title, `D(xxx)` only the abstract, `A(xxx)` only authors, `C(xxx)` only categories; `P c time` compares the publication time, where `c` is one of `<`, `>`, `=`, `<=`, `>=`, `<>` and `time` is written `YYYY/MM/DD` or `YY/MM/DD` (a two-digit year means 20YY), optionally followed by `hh:mm` or `hh:mm:ss` (local time zone; omitted hours/minutes/seconds are 0).
- **Operators**: `+` or, `*` and, `!` not, parentheses for grouping, precedence `!` > `*` > `+`. For example `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`, `Lost * (Abaddon + Tartarus)`, `(Wahaha Dada) * (P < 2026/12/31 12:30)`, `Alignment + LEAN` (the union of the two keyword searches).
- **Errors are reported in place**: an unknown field, an unmatched parenthesis, an invalid time and so on are shown in red under the search box; no paper list is shown, and it is not passed off as "no matching papers" — that message appears only when a valid formula matches nothing.
- **Without a formula** it is still keyword search: a paper matches when title, abstract, authors or categories contain the input, and inputs such as `GPT (2024)` or `3D (2024)` are not treated as formulas.
- Category tags and the four sort modes (Standard / Newest / Oldest first / Custom weights) are unchanged; the app version is bumped to 1.1.0 on all five clients and in the system info at the bottom of Me → Settings, while the protocol stays OpenPaperProtocol 1.0.0.

For the full syntax and rules see [Reading in the feed](#reading-in-the-feed).

## What it is

- **Content lives in repositories, not on a platform.** Every publisher publishes from their own Git repository: the paper list in `.opp/papers.json`, ratings and comments in `.opp/reviews.json`, author claims in `.opp/claims.json`, identity in `.opp/publisher.json`. The protocol defines the file formats and signature rules; the app reads and verifies accordingly.
- **No recommendations.** The feed is a single list sorted only by rating and publication time; categories are display information and never affect order or grouping.
- **Three separate roles.** A publisher only means "a paper is listed here"; authorship is established by a signed claim from the author; ratings and comments live in their own file.
- **A paper must have a body.** Markdown, PDF, Word, LaTeX and Lean are supported, and every body file is a real file in the repository at `papers/<entry_id>/<original file name>`.
- **Private keys stay on your device.** Nobody can sign on your behalf; the web backend never touches your private key.
- **Repository URLs come from you.** No repository is built in. As long as your token can write to a repository — as long as you hold control of it — that repository will work.

## Contents

- [What's new in 1.1.0](#whats-new-in-110)
- [Download](#download)
- [Interface and navigation](#interface-and-navigation)
- [First launch and initialization](#first-launch-and-initialization)
- [Connecting your own repository (and switching)](#connecting-your-own-repository-and-switching)
- [Subscriptions](#subscriptions)
- [Publishing a paper](#publishing-a-paper)
- [Rating, commenting, claiming and disputes](#rating-commenting-claiming-and-disputes)
- [Me: devices and keys, blocks, settings](#me-devices-and-keys-blocks-settings)
- [Protocol and files in the repository](#protocol-and-files-in-the-repository)
- [Data and privacy](#data-and-privacy)
- [Run and build from source](#run-and-build-from-source)
- [Documentation](#documentation)

## Download

### Latest 1.1.0

| Platform | Architecture | Installer | Size |
| --- | --- | --- | --- |
| macOS | Apple Silicon (arm64) | [openpaper_v1.1.0_arm64.dmg](dist/openpaper_v1.1.0_arm64.dmg) | 6,166,658 bytes |
| macOS | Intel (x64) | [openpaper_v1.1.0_x64.dmg](dist/openpaper_v1.1.0_x64.dmg) | 6,393,567 bytes |
| Windows | x64 | [openpaper_v1.1.0.exe](dist/openpaper_v1.1.0.exe) | 5,313,887 bytes |
| Android | Android 8.0 or later | [openpaper_v1.1.0.apk](dist/openpaper_v1.1.0.apk) | 5,091,161 bytes |

SHA-256:

```
2692f711bdb541b2a84a8557ce027c1146c84d52a8a20dbd606d1cc0e87a943e  openpaper_v1.1.0_arm64.dmg
3477c5bebb24148022fac2223a018895db7b08fe0410335406ab53779656d062  openpaper_v1.1.0_x64.dmg
c5875ed39b28f9bb6f42920aa0eda09e230e605605128ea23b2ecafdaac4463c  openpaper_v1.1.0.exe
d9133a8cbb49451807bc094ecb428ba2ebe39e418e7196ee4b733ab95134dbf7  openpaper_v1.1.0.apk
```

### Older versions

| Version | Platform | Architecture | Installer | Size |
| --- | --- | --- | --- | --- |
| 1.1.0 | macOS | Apple Silicon (arm64) | [openpaper_v1.1.0_arm64.dmg](dist/openpaper_v1.1.0_arm64.dmg) | 6,166,658 bytes |
| 1.1.0 | macOS | Intel (x64) | [openpaper_v1.1.0_x64.dmg](dist/openpaper_v1.1.0_x64.dmg) | 6,393,567 bytes |
| 1.1.0 | Windows | x64 | [openpaper_v1.1.0.exe](dist/openpaper_v1.1.0.exe) | 5,313,887 bytes |
| 1.1.0 | Android | Android 8.0 or later | [openpaper_v1.1.0.apk](dist/openpaper_v1.1.0.apk) | 5,091,161 bytes |
| 1.0.0 | macOS | Apple Silicon (arm64) | [openpaper_v1.0.0_arm64.dmg](dist/openpaper_v1.0.0_arm64.dmg) | 6,164,367 bytes |
| 1.0.0 | macOS | Intel (x64) | [openpaper_v1.0.0_x64.dmg](dist/openpaper_v1.0.0_x64.dmg) | 6,390,540 bytes |
| 1.0.0 | Windows | x64 | [openpaper_v1.0.0.exe](dist/openpaper_v1.0.0.exe) | 5,311,258 bytes |
| 1.0.0 | Android | Android 8.0 or later | [openpaper_v1.0.0.apk](dist/openpaper_v1.0.0.apk) | 5,087,689 bytes |

SHA-256:

```
2692f711bdb541b2a84a8557ce027c1146c84d52a8a20dbd606d1cc0e87a943e  openpaper_v1.1.0_arm64.dmg
3477c5bebb24148022fac2223a018895db7b08fe0410335406ab53779656d062  openpaper_v1.1.0_x64.dmg
c5875ed39b28f9bb6f42920aa0eda09e230e605605128ea23b2ecafdaac4463c  openpaper_v1.1.0.exe
d9133a8cbb49451807bc094ecb428ba2ebe39e418e7196ee4b733ab95134dbf7  openpaper_v1.1.0.apk
028314bc0ce052b95f4b6419fb9798a3a8f262d66bea4d33e722a90ad29835de  openpaper_v1.0.0_arm64.dmg
8ac41c1382b8ba5259a6dcf9d98175500d29eac46a421ca35a3c0487ae545e9c  openpaper_v1.0.0_x64.dmg
9835e4d4c3f60d666b2cc51485dc98429e6d4d7e9fbfbfe337c1dc92d0639859  openpaper_v1.0.0.exe
4116c46f9fc29b6b59f559081a6d130652914be3c4523eb636c474d9c2f59f1b  openpaper_v1.0.0.apk
```

- **macOS**: pick the DMG that matches your chip — `_arm64` for Apple Silicon (M series), `_x64` for Intel. The package is ad-hoc signed and not notarized; if macOS blocks the first launch, right-click OpenPaper in Finder and choose "Open", or click "Open Anyway" under System Settings → Privacy & Security.
- **Windows**: an NSIS installer, not code-signed. When SmartScreen appears, choose "More info → Run anyway". If WebView2 is missing, the installer downloads it automatically.
- **Android**: a release-signed APK (APK Signature Scheme v2). Allow "Install unknown apps" when prompted.
- **iOS and Web**: no iOS package yet (it requires signing with an Apple Developer account). The web app is served by the web backend — see [Run and build from source](#run-and-build-from-source).

## Interface and navigation

Four top-level entries (a bottom tab bar on phones, a side rail on wide screens):

| Entry | What it holds |
| --- | --- |
| Papers | One list aggregating all subscriptions: search (keywords and search formulas), sorting, category tags |
| Publish | The paper form (`/publish`) |
| Subscriptions | Subscription list: add, refresh, pause / resume, unsubscribe, import from a subscription list |
| Me | My repository · My ratings & comments · Devices & keys · Blocks · Settings |

The feed lists one paper per row: authors · category · venue (when present) · publication date (`YYYY/MM/DD`) · number of sources, all on the same line. Tap a row to open the paper detail page; on the detail page, "Read paper" opens the full-screen reader (`/read/:paperId`), where Markdown, PDF, Word, LaTeX and Lean all fill the whole viewport with no side rail, no tab bar and no top bar.

## First launch and initialization

### 1. Log in / register

- The app opens on the login page: enter **Username** and **Password**, then **Log in**. First time here? Click **Register a new account**, fill in username, password and confirmation — you are logged in as soon as registration succeeds.
- Usernames are 2–32 characters, must start with a letter or digit, and may contain letters, digits, underscores, hyphens and dots. Passwords are 8–128 characters.
- On macOS / Windows / Android / iOS the account is a local profile that lives only on this device and needs no server; on the web it is an account on the web backend.

### 2. The "Get started" wizard (four steps)

After logging in, if no repository is connected yet, the wizard opens automatically. The four dots at the top show the steps: **Git access token → Repository URL → Publisher identity → Initialize repository**. "Close ✕" in the top-right corner exits the wizard at any time (see the end of this section).

#### Step 1 · Git access token

Create a GitHub fine-grained personal access token:

1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token (the app has a direct link: "Create a token on GitHub").
2. Repository access: pick the repository you will publish from (or All repositories).
3. Repository permissions → Contents: choose Read and write.
4. Copy the token right away (GitHub shows it only once), paste it into **Git access token**, then click **Save token**.

The token is kept on your side only (encrypted by the backend on the web, stored on this device in the native apps). It is never written into a repository or into logs.

#### Step 2 · Repository URL

Enter your repository URL, for example `https://github.com/<user>/<repo>.git` (create an empty repository on GitHub first if you don't have one). Click **Probe repository**: the app checks whether the repository is empty, what the default branch is called, whether `.opp/` exists, which publisher identity it belongs to, and whether the token can write. The probe result decides which button appears in step 4.

#### Step 3 · Publisher identity

- **This device has no identity yet**: fill in **Display name** and **Passphrase** (at least 8 characters) → **Save**. The app generates an Ed25519 key pair on this device; the publisher ID looks like `k_…`, and the private key is encrypted with your passphrase and stays on this device.
- **This device has an identity, but it is locked**: pick the key in the list, enter the passphrase → **Unlock**.
- **Want several devices to share one publisher identity**: export a `.oppkey` backup under Me → Devices & keys and import it on the other device (both are passphrase-encrypted).

#### Step 4 · Initialize repository

| Probe result | Primary button | What happens |
| --- | --- | --- |
| Empty repository | Initialize and commit | Writes the four signed skeleton files `.opp/publisher.json`, `.opp/papers.json`, `.opp/reviews.json`, `.opp/claims.json` in one commit |
| `.opp/` exists and belongs to the local identity | Confirm | Connects as is; nothing on the remote changes |
| `.opp/` exists and belongs to another identity | Take over with the local identity | Keeps existing papers, ratings and claims, replaces `id` and `issued_at` with your identity and re-signs the four files in one commit |
| Non-empty, no `.opp/` | `.opp/` | Adds the four `.opp/` files on top of the existing content; existing files stay untouched |

A successful commit takes you to the feed, and the wizard ends.

**You can skip at any time**: click "Close ✕" in the top-right corner → you enter read-only browsing, where you can already add subscriptions and read papers. Without a connected repository, publishing, rating, commenting and claiming will first ask you to connect one. Later, go through the same flow under Me → My repository; the skipped state is remembered per account on this device, so the wizard does not pop up again on the next login.

## Connecting your own repository (and switching)

Where: **Me → My repository** (`/me/repo`).

When no repository is connected, this page is the connection form:

1. **Git access token**: paste a GitHub fine-grained PAT (Repository permissions → Contents set to Read and write). You may leave it empty if a token is already saved and can be decrypted.
2. **Repository URL** → **Probe repository**. If you typed a token, it is saved right before probing.
3. The action that appears depends on the probe:
   - Empty repository: display name + passphrase → **Initialize and commit**.
   - `.opp/` exists: unlock one of your local keys → **Confirm** if it is the same identity, **Take over with the local identity** if it is someone else's.
   - Non-empty, no `.opp/`: click **`.opp/`** to add the protocol files.
4. Once connected, the page shows the repository URL, branch and publisher id, plus two buttons: **Publish a paper** and **Change repository**.

Rules to know:

- **Control is the only gate.** As long as your token can write to the repository, the repository will work — even if `.opp/` belongs to another publisher identity; taking over keeps the papers, ratings and claims and only swaps the identity to yours and re-signs.
- **Switch any time.** "Change repository" opens the same form as the first time (with a **Cancel** button). Connect as many repositories as you like and switch back and forth; a repository you used before never blocks a different one.
- **No identity on this device**: the page says "No identity on this device yet — create or import one under Devices & keys" and links there.
- **Insufficient permissions are stated plainly**, e.g. "the repository is readable but not writable", "the token expired, please authorize again", "repository not found, or no permission to see it".

## Subscriptions

Where: **Subscriptions** (`/subscriptions`).

### Add a subscription

1. Click **+** in the top-right corner (an empty list also shows an **Add subscription** button).
2. Fill in the sheet:
   - **Repository URL**: for example `https://github.com/owner/repo.git` — anyone's repository.
   - **Scope**: two checkboxes, Papers and Reviews. Both checked = papers + reviews; only Papers = papers only; only Reviews = reviews only. At least one is required.
   - **Weight**: 0–2, default 1. This is the `ω` in ranking: how much this repository counts in the combined score.
3. Click **Add subscription**: the app probes and fetches once right away, and the content shows up in the feed immediately.

### Manage subscriptions

- Each item shows the repository URL, a scope badge, the weight `ω`, the last fetch time; a failed fetch shows "Fetch error".
- **Refresh** re-fetches that one repository; ⟳ in the top-right refreshes all subscriptions in turn.
- Swipe an item left: **Pause / Resume**, **Unsubscribe**.
- **Import a subscription list**: the card at the bottom of the page, "Import a subscription list from a repository" → enter a repository URL → **Preview list** (reads `.opp/subscriptions.json` from that repository and shows whether the list is signed) → tick the items → **Import selected**.

### Reading in the feed

- The search box filters as you type and supports search formulas. A base term has three forms: `xxx` and `(xxx)` are a bare keyword searched in title, abstract, authors and categories (case-insensitive; a phrase such as `(Lost Abaddon)` matches as a whole); `T(xxx)` limits to the title, `D(xxx)` to the abstract, `A(xxx)` to authors, `C(xxx)` to categories; `P c time` compares the publication time, with `c` one of `<`, `>`, `=`, `<=`, `>=`, `<>`, and `time` written `YYYY/MM/DD` or `YY/MM/DD`, optionally with `hh:mm` or `hh:mm:ss` (local time zone; omitted hours/minutes/seconds are 0; a two-digit year means 20YY). Base terms combine with `+` or, `*` and, `!` not and parentheses for grouping — for example `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`, `Lost * (Abaddon + Tartarus)`, `(Wahaha Dada) * (P < 2026/12/31 12:30)`, `Alignment + LEAN` (the union of the two keyword searches). Any input containing `+` / `*` / `!`, a single English letter followed by parentheses (`X(…)`), `P` followed by a comparison operator, or the whole input wrapped in parentheses (`(xxx)`) is parsed as a formula; only `T` / `D` / `A` / `C` are accepted as fields, and a malformed formula is reported in place rather than shown as no results. Otherwise the whole input searches title, abstract, authors and categories as keywords. Category tags narrow to one category; four sort modes: Standard (rating + time), Newest, Oldest first, Custom weights.
- Paper row: authors · category · venue (when present) · publication date `YYYY/MM/DD` · number of sources, on one line.
- Paging: 20 items at a time; scrolling to the end loads the next 20 automatically and stops when everything is loaded; changing the search text or sort mode goes back to the first 20. The paper list on an author page is paged the same way.
- Swipe a paper row left: **Rate** (opens the detail page to rate), **Block this paper**.
- Lift blocks under Me → Blocks.

## Publishing a paper

Where: **Publish** (`/publish`) — one of the four top-level entries, so you do not have to go through My repository first. Without a connected repository, this page explains the situation and offers a button to My repository.

### The form

| Field | Required | Notes |
| --- | --- | --- |
| Title | Yes | The paper title |
| Authors (one per line: Name \| ORCID) | Yes | One author per line as `Name \| ORCID`; ORCID may be omitted. Line order is author order — the first line is the first author |
| Categories (comma separated) | Yes | For example `cs.IR, cs.DL`; the first one is used as the category tag and for filtering by category |
| DOI or arXiv (optional) | No | `10.…` or `doi.org/…` becomes a DOI; an arXiv id (such as `2401.01234`) or `arxiv.org/…` becomes an arXiv id; `https://…` becomes a link |
| Abstract | No | The abstract |
| Body (required, one or more) | **Yes** | At least one file; see below |

Example of the authors field:

```
Zhang Wei | 0000-0001-2345-6789
Li Na
```

### Body: required, one or more files

- Supported formats (detected from the file extension): Markdown `.md` / `.markdown`, PDF `.pdf`, Word `.docx`, LaTeX source `.tex` / `.ltx` / `.latex`, Lean source `.lean`.
- Limits: at most 10 files; text formats (Markdown / LaTeX / Lean) up to 200,000 characters; binary formats (PDF / Word) up to 32 MB; empty files, unsupported formats and over-limit files are rejected on the spot.
- Each body file shows a format badge, the file name and its character count or size, with a ✕ to remove it.
- With no file added, the field keeps showing the message "A paper must have a body: add at least one body file to publish" and the **Commit to repository** button stays disabled.

### Committing

1. Click **Commit to repository**.
2. If the private key is still locked, an unlock dialog appears first: enter your passphrase to unlock, and the original action continues.
3. The app creates an `entry_id` for the new paper (`e_…`) and commits each body file as a real file at `papers/<entry_id>/<original file name>`, together with the signed `.opp/papers.json`, in one commit to your repository — visible directly on GitHub.
4. After a successful commit, the app re-fetches your repository immediately, and the new paper shows up in the feed right away.

`.opp/papers.json` never embeds the body text: each body file is recorded only as format, path, byte size, sha256 and file name.

To let others see your paper: give them the repository URL and they add it under Subscriptions; you can also ship a `.opp/subscriptions.json` subscription list in your repository for them to "Import selected".

## Rating, commenting, claiming and disputes

All of these write operations require a connected repository and an unlocked private key at write time.

- **Rating**: on the paper detail page, drag the 0–10 integer slider under **My rating** (releasing submits), or tap the 5 / 8 / 10 shortcut buttons. Rating again replaces your previous rating (the new record `supersedes` the old one); you can also withdraw it. Ratings go into `.opp/reviews.json` in your repository.
- **Comment**: on the paper detail page click **Comment** → type (up to 4,000 characters) → **Submit**. A comment without a rating is fine.
- **Offline queue**: offline ratings and comments are queued first (the banner shows "N pending"); they sync automatically once you are back online.
- **Claim an author position**: paper detail → **Claim** next to an author → fill in the claimant name, ORCID, public accounts (such as `github.com/yourname`) and an email domain (at least one piece of evidence) → **Submit claim**. If the claim does not match the author position, the app warns that it will be marked "claim mismatch" and lets you continue or cancel. Claims go into `.opp/claims.json` and can be revoked from the detail page (**Revoke claim**).
- **Dispute**: paper detail → **File a dispute** → choose a subject (unauthorized publication, wrong metadata, duplicate, false claim, other) → write the statement (up to 2,000 characters) → **Submit dispute**.
- **Author page**: click a verified author's name in a paper row to see that author's verified papers; you can also block the author there.

## Me: devices and keys, blocks, settings

- **Me → Devices & keys**: see the identities and keys on this device; unlock a private key; create a new identity (display name + passphrase); export a `.oppkey` backup (passphrase-encrypted JSON); import a `.oppkey` (paste the JSON text + passphrase).
- **Me → Blocks**: lift blocks (five kinds: author, publisher, repository, rater, paper; blocks apply on this device only).
- **Me → Settings**:
  - Appearance: follow system / light / dark
  - Language: 中文 / English
  - Ranking weights: α (own rating), β (others' ratings), γ (time), with the constraint α ≥ β + γ and the three summing to 1
  - One small line at the very bottom of the page: `OpenPaper 1.1.0 · protocol 1.0.0 · <client> · build YYYY/MM/DD`
- **Me → My ratings & comments**: lists the ratings and comments you have given.
- **Export data / Log out** live on the Me page.

## Protocol and files in the repository

| File | Contents |
| --- | --- |
| `.opp/publisher.json` | Publisher identity: `id`, display name, public keys, members, revocations |
| `.opp/papers.json` | Paper list; body files live under `papers/<entry_id>/<original file name>` |
| `.opp/reviews.json` | Ratings and comments |
| `.opp/claims.json` | Author claims, claim revocations, disputes |
| `.opp/subscriptions.json` | Optional: a subscription list others can import |

- Signatures: an object is canonicalized with RFC 8785 (JCS), then signed with Ed25519 over the whole object minus the top-level `sig`.
- The source list on a paper's detail page marks each source as `signed`, "Unsigned" or `invalid`; files whose signature does not match are not accepted as signed content.

The full specification is [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md).

## Data and privacy

- **macOS / Windows / Android / iOS**: your account, subscriptions, fetched snapshots and encrypted keys all live on this device. The app talks to no server; Git access goes straight from this device to GitHub.
- **Web**: your account, subscriptions and fetch cache live in that account's database on the web backend; your private key lives only in your browser's IndexedDB (passphrase-encrypted), and the backend never touches it.
- Repository URLs are not built in; they are always entered by you at runtime.
- No recommendations, no usage analytics, no third-party tracking scripts.

## Run and build from source

Environment: Node 24.3, pnpm 12.3.4; building the desktop app needs Rust ≥ 1.92 (Tauri 2.13); Android needs JDK 21 and the Android SDK (compileSdk 37).

```bash
pnpm install

pnpm -F @opp/web dev            # web frontend dev server (http://localhost:5173)
pnpm -F @opp/web-server dev     # web backend (http://127.0.0.1:8781; config template apps/web-server/config.example.json)
pnpm -F @opp/desktop dev        # desktop dev
pnpm test                       # unit and integration tests
pnpm typecheck
```

### Packaging

```bash
pnpm -F @opp/desktop build:dmg     # macOS: one DMG each for arm64 and x64
pnpm -F @opp/desktop build:win     # Windows: NSIS installer (cross-compiled from macOS)
pnpm -F @opp/mobile build:android  # Android: release APK
pnpm dist:build                    # all three in one go, collected into dist/openpaper_v<version>.*
```

- There is a single source of the version number: `version` in the root `package.json`. Before building, `pnpm dist:build` syncs it into the `package.json` files of `apps/web|desktop|mobile`, `tauri.conf.json`, the Android `versionName` and the iOS `MARKETING_VERSION`; then it builds macOS → Windows → Android in order and finally collects everything into `dist/`, printing sizes and sha256.
- Both macOS architectures need the two Rust targets: `rustup target add aarch64-apple-darwin x86_64-apple-darwin`.
- Cross-compiling for Windows needs the `x86_64-pc-windows-msvc` target, `cargo-xwin`, LLVM (`llvm-rc` / `clang-cl` / `lld-link`) and NSIS (`makensis`).
- The Android release is signed with `apps/mobile/android/openpaper-release.jks` and `apps/mobile/android/keystore.properties` (both excluded from version control; every future upgrade must use the same key).
- iOS: `pnpm -F @opp/mobile build:ios` (`cap sync ios` → archive → export ipa) needs Xcode 26, a signed-in Apple account and `DEVELOPMENT_TEAM`; the project is ready (`MARKETING_VERSION` 1.1.0) but no signed package has been produced yet.

## Documentation

- [docs/README.md](docs/README.md): the implementation specification set (product scope, architecture, protocol core, Git integration, identity, web backend, offline, design system, UX flows, client shells, testing and acceptance).
- [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md): the OpenPaperProtocol 1.0.0 specification.
