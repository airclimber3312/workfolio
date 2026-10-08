# Build and publish Workfolio manually

Run these commands from `F:\Apps\workfolio`. The current source version is **1.2.3**. This is a source-only version; no 1.2.3 installer or GitHub release has been created. No packaging script uploads files or pushes Git commits.

## Build Setup and the extracted app

```powershell
.\scripts\build-backend.ps1
npm run package:win
node scripts/verify-local-release.cjs
```

Outputs:
- Extracted app: `release/workfolio/workfolio-1.2.3/win-unpacked/Workfolio.exe` (keep its entire folder).
- Setup: `release/workfolio/workfolio-1.2.3/nsis-web/Workfolio-1.2.3-Setup.exe`.
- Setup payload: `release/workfolio/workfolio-1.2.3/nsis-web/workfolio-1.2.3-x64.nsis.7z`.

Keep Setup and its payload together. Close the older Workfolio app before launching the updated executable; the single-instance lock otherwise focuses the older app. Existing recordings, notes and models remain in the same profile. If a shortcut shows the previous icon, recreate it pointing at the new version's executable.

For only an extracted app, use `npm run package:dir` instead.

## Prepare downloadable files (optional)

```powershell
node scripts/prepare-release-assets.cjs
```

This writes SHA256 checksums, Setup, extraction tools and numbered payload parts in `release/workfolio/v1.2.3`. The large runtime payload is split to fit GitHub's per-file limit. Download recipients should keep all assets together and run `Prepare-Workfolio-1.2.3.ps1`; add `-Extract` for an extracted app instead of Setup. The local extracted build above already works without this extra extraction step.

## Push source and publish (only when you choose)

Review changes first:

```powershell
git diff
git status --short
git add .
git commit -m "Rename recording files and add selected note deletion"
git push origin main
gh release create v1.2.3 --draft --target main --title "Workfolio 1.2.3" --notes-file docs/releases/1.2.3.md
$taskAssets = @(Get-ChildItem -LiteralPath release/workfolio/v1.2.3 -File | Where-Object { $_.Name -notmatch '\.nsis\.7z$|\.joining$' } | ForEach-Object { $_.FullName })
gh release upload v1.2.3 @taskAssets --clobber
gh release view v1.2.3
```

Confirm all numbered parts uploaded before publishing:

```powershell
gh release edit v1.2.3 --draft=false --latest
```

The earlier 1.2.1 draft was not published. Leave existing drafts unchanged unless you choose to manage them separately.

## Clean generated outputs

After the complete current Setup/payload exists and local verification above passes (or downloadable assets have been prepared):

```powershell
npm run clean:artifacts -- --dry-run
npm run clean:artifacts
```

The guard verifies current checksums before deleting old generated versions and test results. It preserves folders used by running Workfolio processes. Close older versions and run cleanup again to remove their generated folders. Installed profile data is separate.
