# Contributing to ATLAS

[English](CONTRIBUTING.md) | [日本語](CONTRIBUTING.ja.md)

Thank you for your interest. This project follows a unified development
workflow; please read it before opening a pull request.

## Development workflow

1. **Open an issue first.** Every change starts with an issue (use the
   issue templates). Describe the purpose, the planned work, and the
   definition of done.
2. **Create a branch from `main`** named `<type>/<issue-number>-<slug>`,
   e.g. `feat/12-test-command`, `fix/9-summary-resend`, `docs/3-readme`.
3. **Implement and test.** Run `npm run check` locally (typecheck, import boundaries,
   public-readiness scan, and the full test suite); it must pass.
   Map-asset-dependent tests skip with a reason when the assets
   are absent (see docs/assets.md).
4. **Open a pull request.** Fill in the PR template and link the issue
   with `Closes #<number>`.
5. **Merge with "Rebase and merge"** to keep the history of `main`
   linear, then delete the branch.

## Commit messages

Commit messages use **Conventional Commits with English subjects**:

```
feat: add master data counts display and the /test command
fix: persist the daily summary posted date to stop re-sending after restarts
docs: update documentation for v1.0.0
```

Types in use: `feat`, `fix`, `docs`, `test`, `chore`, `refactor`.

## Code comments

Comments follow the convention of the ATLAS hub repository:
banner headers with an emoji title at the top of each module, and
subject-matched emoji markers on substantive comments
(📌 point, 📍 location, 🕐 time, 🔢 count, ⚠️ caution, 🔄 reconnect/update,
📡 streaming, 🌊 tsunami/water, 🏞️ river, 🌡️ heat, 🌀 typhoon, 🌋 volcano).
See DESIGN.md for the recorded decision.

## Releases

Releases are cut from `main`: bump the version, tag `vX.Y.Z`, and publish
a GitHub Release with notes only (no binaries are attached).

## Versioning

- Versions follow Semantic Versioning. The canonical version lives in
  `package.json`; keep the README and tests in step when it changes.
- Record changes under `## [Unreleased]` in `CHANGELOG.md` (Keep a
  Changelog format) and rename that section to `## [X.Y.Z] - YYYY-MM-DD`
  at release time.
- Tags are GPG-signed `vX.Y.Z` only. Release notes follow the Misskey
  style: area headings with one-line `Enhance:` / `Fix:` items.

## Notes

- Never commit secrets. Configuration goes in `.env` (see `.env.example`);
  `.env` is git-ignored.
- The bot requires a running ATLAS hub instance; see the README for
  setup.
