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

---

## What it is

- **Content lives in repositories, not on a platform.** Every publisher publishes from their own Git repository: the paper list in `.opp/papers.json`, ratings and comments in `.opp/reviews.json`, author claims in `.opp/claims.json`, identity in `.opp/publisher.json`. The protocol defines the file formats and signature rules; the app reads and verifies accordingly.
- **No recommendations.** The feed is a single list sorted only by rating and publication time; categories are display information and never affect order or grouping.
- **Three separate roles.** A publisher only means "a paper is listed here"; authorship is established by a signed claim from the author; ratings and comments live in their own file.
- **A paper must have a body.** Markdown, PDF, Word, LaTeX and Lean are supported, and every body file is a real file in the repository at `papers/<entry_id>/<original file name>`.
- **Private keys stay on your device.** Nobody can sign on your behalf; the web backend never touches your private key.
- **Repository URLs come from you.** No repository is built in. As long as your token can write to a repository — as long as you hold control of it — that repository will work.

---

## Contents

- [Download](#download)
- [Quick start](#quick-start)
- [Search formulas](#search-formulas)
- [Essentials](#essentials)
- [Protocol and files in the repository](#protocol-and-files-in-the-repository)
- [Data and privacy](#data-and-privacy)
- [Run and build from source](#run-and-build-from-source)
- [Documentation](#documentation)
- [Changelog](#changelog)
- [Older versions](#older-versions)

---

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

- **macOS**: pick the DMG that matches your chip — `_arm64` for Apple Silicon (M series), `_x64` for Intel. The package is ad-hoc signed and not notarized; if macOS blocks the first launch, right-click OpenPaper in Finder and choose "Open", or click "Open Anyway" under System Settings → Privacy & Security.
- **Windows**: an NSIS installer, not code-signed. When SmartScreen appears, choose "More info → Run anyway". If WebView2 is missing, the installer downloads it automatically.
- **Android**: a release-signed APK (APK Signature Scheme v2). Allow "Install unknown apps" when prompted.
- **iOS and Web**: no iOS package yet (it requires signing with an Apple Developer account). The web app is served by the web backend — see [Run and build from source](#run-and-build-from-source).

---

## Quick start

The first launch asks you to log in or register: on macOS / Windows / Android / iOS the account is a local profile, while on the web it is an account on the web backend. To publish papers you need a GitHub repository and a fine-grained personal access token that can write to it (GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens; Repository permissions → Contents: Read and write); the wizard includes a direct link.

1. **Connect a repository.** After logging in, a four-step wizard opens: Git access token → Repository URL (Probe repository) → Publisher identity → Initialize repository. The probe result decides which button you see:

   | Probe result | Action |
   | --- | --- |
   | Empty repository | Initialize and commit: writes the four signed skeleton files under `.opp/` in one commit |
   | `.opp/` exists, owned by the local identity | Confirm: connect as is, nothing on the remote changes |
   | `.opp/` exists, owned by another identity | Take over with the local identity: keeps existing papers, ratings and claims and re-signs the four files |
   | Non-empty, no `.opp/` | `.opp/`: adds the four protocol files on top of the existing content |

   You can close the wizard at any time and browse read-only; without a connected repository, publishing, rating, commenting and claiming first ask you to connect one. Later, do the same flow under Me → My repository, where you can also switch repositories at any time.
2. **Publisher identity.** The app generates an Ed25519 key pair on this device; the publisher ID looks like `k_…`, and the private key is encrypted with your passphrase and stays on this device. To share one identity across devices, export a `.oppkey` backup under Me → Devices & keys and import it on the other device.
3. **Subscribe.** Under Subscriptions, enter a repository URL and pick the scope (Papers / Reviews) and the weight `ω` (0–2, default 1 — how much this repository counts in the combined score). You can also import a subscription list from another repository's `.opp/subscriptions.json`.
4. **Publish.** Under Publish, fill in title, authors (one per line as `Name | ORCID`; line order is author order), categories (comma separated), optional DOI / arXiv and abstract, and add at least one body file (Markdown, PDF, Word, LaTeX, Lean). Commit to repository pushes the body files and the signed `.opp/papers.json` in one commit to your own repository, and the paper shows up in the feed right away.
5. **Take part.** On a paper's detail page you can rate (0–10), comment (up to 4,000 characters), claim an author position and file a dispute. All of these need a connected repository and an unlocked private key; offline they are queued and sync automatically once you are back online.

---

## Search formulas

The feed's search box supports search formulas: narrow by field and by publication time, and combine conditions with and / or / not. Without a formula the whole input is searched as keywords — a paper matches when title, abstract, authors or categories contain it (`GPT (2024)` and `3D (2024)` are not treated as formulas).

- **Base terms**
  - `xxx` or `(xxx)`: searched in title, abstract, authors and categories, case-insensitive; a phrase such as `(Lost Abaddon)` matches as a whole.
  - `T(xxx)` title only, `D(xxx)` abstract only, `A(xxx)` authors only, `C(xxx)` categories only.
  - `P c time`: compares the publication time. `c` is one of `<` (before), `>` (after), `=` (equal), `<=` (not after), `>=` (not before), `<>` (not equal); `time` is written `YYYY/MM/DD` or `YY/MM/DD` (a two-digit year means 20YY; month and day may be one or two digits), optionally followed by `hh:mm` or `hh:mm:ss`, in the local time zone, with omitted hours/minutes/seconds as 0.
- **Operators**: `+` or, `*` and, `!` not, parentheses for grouping; precedence `!` > `*` > `+`, left to right within the same level.
- **Parsing**: input containing `+`, `*`, `!`, `X(…)` (a single English letter followed by parentheses), `P` plus a comparison operator, or the whole input wrapped in parentheses is parsed as a formula; only `T` / `D` / `A` / `C` are accepted as fields. A syntax error (unknown field, unmatched parenthesis, invalid time) is shown in red under the search box and no list is shown; "no matching papers" appears only when a valid formula matches nothing.
- **Examples**
  - `(A(LostAbaddon) * D(量子)) + (T(量子) * !D(黑洞))`: authored by LostAbaddon with 量子 in the abstract, or 量子 in the title without 黑洞 in the abstract.
  - `Lost * (Abaddon + Tartarus)`: one of title, abstract, authors and categories contains Lost, and one of the four contains Abaddon or Tartarus.
  - `(Wahaha Dada) * (P < 2026/12/31 12:30)`: published before 2026-12-31 12:30:00 and one of the four contains "Wahaha Dada".
  - `Alignment + LEAN`: the union of the two keyword searches.

---

## Essentials

Four top-level entries: **Papers** (one list aggregating all subscriptions), **Publish**, **Subscriptions**, **Me** (My repository · My ratings & comments · Devices & keys · Blocks · Settings).

- **Feed**: one paper per row (authors · category · venue when present · publication date · number of sources); sorted only by rating and publication time, with category tags as a separate filter that never affects order. Four sort modes: Standard (rating + time), Newest, Oldest first, Custom weights. 20 items per batch, loaded automatically as you scroll. Swipe a row left to rate or block it.
- **Reading**: tap a row for the paper detail page; "Read paper" opens a full-screen reader where all five formats fill the whole viewport.
- **Rating and comments**: "My rating" on the detail page is 0–10, re-rating supersedes the old rating and you can withdraw it; a comment can stand alone. Both go into `.opp/reviews.json` in your repository.
- **Claims and disputes**: "Claim" next to an author needs at least one piece of evidence (ORCID, public account, institutional email domain); anyone can file a dispute (unauthorized publication / wrong metadata / duplicate / false claim / other) from the detail page.
- **Blocks**: apply on this device only; lift them under Me → Blocks.
- **Settings**: appearance (follow system / light / dark), language (中文 / English), ranking weights α (own rating), β (others' ratings), γ (time) with α ≥ β + γ and the three summing to 1.

---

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

---

## Data and privacy

- **macOS / Windows / Android / iOS**: your account, subscriptions, fetched snapshots and encrypted keys all live on this device. The app talks to no server; Git access goes straight from this device to GitHub.
- **Web**: your account, subscriptions and fetch cache live in that account's database on the web backend; your private key lives only in your browser's IndexedDB (passphrase-encrypted), and the backend never touches it.
- Repository URLs are not built in; they are always entered by you at runtime.
- No recommendations, no usage analytics, no third-party tracking scripts.

---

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
- Per-platform build requirements and signing (the two macOS Rust targets, `cargo-xwin` / LLVM / NSIS for Windows, `openpaper-release.jks` for Android, `pnpm -F @opp/mobile build:ios` and Xcode for iOS) are in [docs/10-client-shells.md](docs/10-client-shells.md).

---

## Documentation

- [docs/README.md](docs/README.md): the implementation specification set (product scope, architecture, protocol core, Git integration, identity, web backend, offline, design system, UX flows, client shells, testing and acceptance).
- [OPP-Protocol-v1.0.0.md](https://github.com/LostAbaddon/OpenPaperProtocol/blob/master/OPP-Protocol-v1.0.0.md): the OpenPaperProtocol 1.0.0 specification.

---

## Changelog

### 1.1.0

**Paper search got stronger**: the feed's search box is upgraded from a whole-input keyword substring match to search formulas — narrow by title, abstract, authors, categories and publication time, and combine conditions with `+` (or), `*` (and) and `!` (not); see [Search formulas](#search-formulas) for the syntax. Errors are reported in red under the box instead of being shown as "no matching papers".

- The app version is 1.1.0 on all five clients; the protocol stays OpenPaperProtocol 1.0.0, and category tags and the four sort modes are unchanged.

---

## Older versions

Newest first; the latest 1.1.0 is also listed under [Download](#download) above.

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
