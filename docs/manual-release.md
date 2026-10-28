# Build and publish Workfolio manually

Run these commands from the repository root. The current source version is **1.7.1**. Build the unpacked app with `npm run package:dir`; publish binaries only when requested. Use the commands below to build Setup when needed. Packaging does not upload files or push Git commits; the explicit release:publish command uploads verified assets and publishes the release.

## Build Setup and the extracted app

```powershell
.\scripts\build-backend.ps1
npm run package:win
node scripts/packaged-career-smoke.cjs
node scripts/verify-local-release.cjs
```

Outputs:
- Extracted app: `release/workfolio/workfolio-1.7.1/win-unpacked/Workfolio.exe` (keep its entire folder).
- Setup: `release/workfolio/workfolio-1.7.1/nsis-web/Workfolio-1.7.1-Setup.exe`.
- Setup payload: `release/workfolio/workfolio-1.7.1/nsis-web/workfolio-1.7.1-x64.nsis.7z`.

Keep Setup and its payload together. Close the older Workfolio app before launching the updated executable; the single-instance lock otherwise focuses the older app. Existing recordings, notes and models remain in the same profile. If a shortcut shows the previous icon, recreate it pointing at the new version's executable.

For only an extracted app, use `npm run package:dir` instead.

If the unpacked app is running from the normal build folder, package into a separate folder:

```powershell
$env:WORKFOLIO_BUILD_VARIANT = 'release'
npm run package:win
npm run release:prepare
npm run release:publish
Remove-Item Env:\WORKFOLIO_BUILD_VARIANT
```

With this variant, Setup and the unpacked app are built under `release/workfolio/workfolio-1.7.1-release`. Keep the variable set for verification and asset preparation so those commands use the matching build. Download assets remain in `release/workfolio/v1.7.1`.

## Prepare downloadable files (optional)

```powershell
npm run release:prepare
```

This writes SHA256 checksums, Setup, extraction tools and numbered payload parts in `release/workfolio/v1.7.1`. New preparations split the large runtime payload into parts of at most 500 MB to reduce upload retries. Already published packages retain their original part sizes. Download recipients should keep all assets together and run `Prepare-Workfolio-1.7.1.ps1`; add `-Extract` for an extracted app instead of Setup. The local extracted build above already works without this extra extraction step.

## Push source for every version

Commit and push source changes after each version upgrade, as requested. Uploading app binaries or publishing a GitHub release is a separate action and remains manual unless explicitly requested.

Review changes first:

```powershell
git diff
git status --short
git add README.md backend/runtime/gpu.py backend/runtime/system_check.py renderer/src/features/diagnostics/System.tsx tests/backend/test_portability.py package.json package-lock.json docs/manual-release.md docs/releases/1.6.1.md
git commit -m "v1.7.1 Improve profile sync and blacklist management"
git push origin main
```

## Publish app binaries (only when requested)

After preparing and verifying downloadable assets above:

```powershell
npm run release:publish
```

This validates every required asset and checksum before creating a draft, uploads the Setup, extraction tools and all numbered payload parts, verifies GitHub's sizes and SHA256 digests, and publishes only when the complete asset set is present. An empty or incomplete local asset folder stops the command before upload. An interrupted upload stays a draft; run the command again to resume, skipping already verified assets. It refuses to replace a published version. Uploads use at most two connections concurrently, HTTP/1, and a 60-minute timeout per attempt to accommodate slow connections. Each asset retries up to three times with a fresh connection; exhausted retries keep the release as a draft. Run the same command again to resume verified assets.

Do not publish a draft manually before its assets are verified. GitHub's automatically generated source-code archives are not the runnable app.

## Clean generated outputs

After the complete current Setup/payload exists and local verification above passes (or downloadable assets have been prepared):

```powershell
npm run clean:artifacts -- --dry-run
npm run clean:artifacts
```

The guard verifies current checksums before deleting old generated versions and test results. It preserves folders used by running Workfolio processes. Close older versions and run cleanup again to remove their generated folders. Installed profile data is separate. This cleanup is local only: it must not delete GitHub releases or tags.

Add `-- --releases-only` to remove only older local release outputs while retaining test results and backend build caches. Versioned variants such as `-release` and `-preferences` are included. Legacy unpacked folders are removed only when their packaged app version can be identified as older; current and newer versions are preserved. Run with `-- --releases-only --dry-run` to review the targets first.

## Publish the historical 1.3.1?1.3.8 series

```powershell
node scripts/release-range.cjs
```

This publishes the verified current 1.3.8 build first, then builds 1.3.1?1.3.7 in isolated snapshots from their matching commits and locked npm dependencies. The unchanged Python source/runtime is shared through temporary junctions; cleanup removes the junctions themselves. Each historical build passes its unit tests, packaged startup, archive integrity, and checksum checks before upload. Release tags point to the matching commits, and only 1.3.8 is marked Latest. Downloads support both Setup and extracted app workflows. Progress is saved in `release/workfolio/range-status.json`; failed uploads remain drafts and can be resumed. Old local staging/build assets are removed only after the matching remote assets and source tag are verified. Existing GitHub releases are retained.
