# Custom changes to preserve

This is the handoff list for changes added to this fork that are not part of
upstream `main`. Review each item when syncing upstream or preparing a release. Update this inventory whenever a custom change is added or removed: change the grid entry and its matching section together.
Some changes adapt upstream code so these features keep working after refactors.

Fork-specific behavior reconciled against upstream `main` at `38d1bbcc20` on 2026-12-31; the updated fork `main` is integrated into `custom/main`.

## Change inventory

| Change                             | Description                                                                                                                                                    |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GapCode provider                   | Adds GapCode as a distinct provider and preserves its identity through the shared Codex app-server adapter.                                                    |
| GapCode account isolation          | Gives each additional instance its own home, GapGPT sign-in, and matching session usage.                                                                       |
| Model picker account usage         | Adds an opt-in Labs setting for per-account limits in web, desktop and mobile pickers.                                                                         |
| GapCode service tier               | Shares Codex service-tier indicators and exposes GapCode tier selection in the composer footer.                                                                |
| RTL and mixed-script text          | Adds automatic direction fallback and RTL-aware placeholder alignment to the composer.                                                                         |
| Custom-theme environment artwork   | Enables Dev and Nightly artwork previews for user-created themes using their accent color.                                                                     |
| Publish-me project skill           | Requires passing checks and packaged startup tests before publishing Stable or Nightly builds.                                                                 |
| Smaller UI and maintenance changes | Preserves project-folder file-manager access, provider-label, feedback, Windows packaging and post-pack locking fixes, local-tooling, and upstream-sync fixes. |

## Detailed changes

### GapCode provider

- Add GapCode as its own provider, using the GapCode CLI and subscription while
  sharing compatible Codex app-server and transcript formats. Keep its provider
  identity, settings, login, model catalog, session handling, feedback, and
  usage attribution separate from Codex.
- Keep GapCode on the shared Codex app-server adapter so protocol-compatible
  features, including thread-scoped MCP servers and disabled skills, apply to
  GapCode without duplicating the adapter logic.
- Provide GapCode's live model catalog to the shared adapter so model selection
  and native turn settings use GapCode's published models and defaults.
- Stamp native provider threads and their IDs with the configured adapter
  driver, so GapCode threads reopen through GapCode instead of being rejected
  as Codex threads on the next turn.
- Show GapCode and user-configured provider names in provider labels and
  tooltips. Avoid repeating a provider name when the model sub-label says the
  same thing, including differences in whitespace or letter case.
- Show the GapGPT icon and GapCode identity in web and mobile provider lists,
  model pickers, settings, and usage views. Include GapCode in usage summaries.
- Parse GapCode session transcripts for per-request usage while retaining
  `gapcode` as the provider. Show the subscription plan in the status text,
  such as `GapGPT subscription (Pro (More))`, rather than an OpenAI API key
  label.
- Keep GapCode usage limits working for subscription and API-key accounts.
  Pool limits by account, fingerprint account credentials for limit identity,
  ignore rate limits caused by upstream proxies, and debounce real quota
  refreshes.
- Match Codex service-tier indicators: Standard has no speed icon and Fast
  uses the lightning icon. Use the shared Codex service-tier display helper.
- Put GapCode's service-tier picker in the composer footer beside the
  permissions control, matching Codex, instead of grouping it under Reasoning.
- Match Codex update discovery and one-click maintenance logic: check latest
  GapCode CLI versions from `https://gapgpt.app/api/v1/cli/latest-version`,
  expose native update via `gapcode update`, and generate version advisories so
  that update alert boxes, sidebar update pills, and tooltips show for GapCode
  identically to Codex.
- Support GapCode model update required notices in the model picker, mapping
  runtime name `gapcode` to "the GapCode CLI" and adapting catalog minVersion
  checks.

### GapCode account isolation

- Keep the default `gapcode` instance on its existing home and assign each
  additional instance its own `~/.gapcode-t3/<instanceId>` home unless an
  explicit `GAPCODE_HOME path` is configured.
- Resolve the installed GapCode launcher to its bundled executable before
  starting an instance. The launcher resets `GAPCODE_HOME`; never fall back to
  it for an isolated account if executable resolution fails.
- Keep GapGPT browser sign-in, cancellation, and logout attached to the
  instance's home, and read transcript usage from that same home.
- Keep the provider card's GapGPT sign-in action and onboarding login command
  aligned with the selected instance home.

## Model picker account usage

- Keep **Usage limits in the model picker** (`modelPickerUsageEnabled`) off by
  default in Labs across web, desktop, `apps/mobile`, and `apps/mobile-nitro`,
  backed by `@t3tools/client-runtime/model-picker-usage`.
- Match the Usage page styling (compact bars with provider colors, striped
  fills, pace markers, reset countdowns, and amber low-quota warnings) and read
  each provider instance's own reported limits, including separate GapCode
  logins, without extra provider requests.
- For Antigravity, show only available Gemini session and weekly limits under
  the provider icon, in its tooltip, and above the models. Keep Claude/GPT
  quotas on the Usage page.
- Respect the usage display preference (remaining or used), keep the desktop
  shortcut to Usage -> Limits (highlighting the selected limit on the Usage
  page), and keep balances visible until the provider refreshes after reset.
- Label **Usage limits in the model picker** with a `self-added` badge in Labs
  on web, desktop, `apps/mobile`, and `apps/mobile-nitro` (`custom/main` only).
- Open upstream as `pingdotgg/t3code#66300`; if upstream merges it in a future
  sync, adopt upstream's implementation and remove this fork entry.

## Right-to-left and mixed-script text

- Set the composer editor direction from its active line and fall back to
  automatic direction when the line has no strong direction.
- Let placeholder text choose its own direction and align it to the writing
  direction.
- Keep browser coverage for mixed-script Markdown lists and composer input.

## Environment artwork on custom themes

- Allow environment-identification artwork in user-created themes and theme
  previews, deriving its colors from the custom theme accent.
- Use the same artwork colors for the composer send button and preserve the
  built-in theme artwork and identification modes.
- A startup T3 icon accent glow was removed by commit `44796f790e`; it is not
  active on this branch.

## Smaller UI and maintenance changes

- Keep provider labels from duplicating between the provider name and model
  sub-label. Normalize spacing and case before deciding whether to show the
  sub-label.
- Label GapCode as self-added where the provider catalog exposes that status.
  Use GapCode wording for GapCode feedback IDs and provider-specific messages.
- Unpack Windows server ASAR native `.dll`, `.exe`, `.so`, and `.dylib` files
  from both the archive root and subdirectories, and allow the 400-file packaged
  payload limit for the expanded upstream server compile cache.
- Pause for five seconds after generating the server bytecode cache with the
  packaged Windows executable, so Electron Builder can edit that executable's
  resources after Windows releases its image lock.
- Keep the project-folder context menu's Open in File Explorer action, using
  the local file-manager command for the selected project folder.
- Ignore the local `.tools/` directory so a folder-specific Node installation
  does not enter commits.
- `.github/workflows/sync-upstream.yml` updates this fork's `main` from the
  upstream repository on its schedule and supports manual dispatch. Preserve
  that fork sync workflow.

### Publish-me project skill

- Keep `.agents/skills/publish-me/SKILL.md` and its `agents/openai.yaml`
  project metadata discoverable by supported harnesses, with plain UTF-8
  frontmatter that the skills scanner can parse. The skill directs agents to
  read this inventory, reconcile every listed change after syncing, build a
  Windows installer with the explicit GitHub update repository, and publish
  Windows-only Nightlies. Preserve the release gates and linked Windows
  startup guide during syncs. Both channels require passing checks, isolated
  packaged startup and restart with GapCode, and verified draft assets.
- The first feed-enabled Windows release is stable `0.1.7`, tag
  `custom-main-v0.1.7`, at commit `b7b335a51f6f7ad33f9fd531f3ab65d3bcaa006e`.
  Builds through `0.1.6` need one manual install of `0.1.7`; later stable
  releases are discovered by background checks, while users still start the
  download and restart in the app.
- Keep stable tags in the `custom-main-v<MAJOR.MINOR.PATCH>` form. The stable
  updater follows GitHub's latest release and reads `latest.yml`.
- Stable releases include Linux CLI runtime archives for x64 and arm64 plus
  `SHA256SUMS`. These are SSH/server runtimes, not Linux desktop packages,
  AppImages, or WSL runtimes. Nightly releases for this fork are Windows-only.
- Run `.github/workflows/release-ssh-cli-runtime.yml` for the exact release
  version and commit. It must build from `release_commit`, verify the release
  channel and immutable tag target, and attach the two archives and checksums
  to either a draft or already-published release without changing its status.
- When the user explicitly asks to publish on Nightly, publish a Windows x64
  desktop prerelease from `custom/main` with a SemVer `v<version>` tag,
  `nightly.yml` manifest, and blockmap in `armiiin-jp/t3code`. Do not attach
  Linux or macOS assets. Nightly tags must be SemVer because
  electron-updater filters release tags before reading the manifest. Keep it
  separate from Stable's `latest.yml` feed; this is an on-demand release mode,
  not a scheduled build.
- Keep the fork Nightly version at or above upstream's current Nightly version
  prefix. If upstream Nightlies have moved past the latest stable version, use
  their newer prefix and choose a sequence above the highest upstream sequence
  for that prefix, so the fork release remains discoverable by the Nightly
  update feed.
- Keep the root `AGENTS.md` link to this inventory so future syncs and releases
  account for the fork-specific changes.

## Before a future sync or release

1. Compare the current fork with upstream and verify every active item above.
2. Check `git status` for local edits and carry intended changes into the
   release commit.
3. Reconcile custom behavior with upstream's current provider, composer,
   theme, usage, and build implementations. Do not restore the removed startup
   glow as part of preserving active changes.
