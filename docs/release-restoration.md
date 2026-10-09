# Historical release restoration

On October 8, 2026, the Windows downloads for v1.2.9, v1.2.8, v1.2.7, v1.2.6, v1.2.3, v1.2.2, v1.2.1 and v1.1.0 were rebuilt from the preserved Git tags. The Git history and tags were not moved. v1.3.0 remains the latest release.

These are newly built packages, not byte-identical copies of deleted installers. Each build used its tag's JavaScript lockfile and Python source, with the current verified local Python environment. The tagged unit suites, production build, frozen backend audio probe, packaged Electron startup, installer archive integrity and asset checksums were verified before publication. This does not retest every speech model's inference quality.

## v1.2.2 source limitation

The original v1.2.2 tag points to the same commit as v1.2.1 and identifies itself internally as 1.2.1. No separate snapshot of the intended v1.2.2 changes was committed; they first appeared in v1.2.3. The rebuild retains the tag's 1.2.1 application code and corrects only package version metadata to label the download 1.2.2. Its release notes prominently disclose this limitation. Use v1.2.3 or later for the subsequently committed changes.

## Download and run

Download all assets from the chosen release into one folder. Run its `Prepare-Workfolio-<version>.ps1` script to verify and join the payload parts, then run Setup. Add `-Extract` to prepare an unpacked application; keep the entire extracted folder together when running `Workfolio.exe`.

Payload part sizes vary by release. The later historical releases use three parts of up to 1 GB or six parts of up to 500 MB. v1.2.1 preserves its two completed 500 MB parts and uses parts of up to 100 MB for the remainder; v1.1.0 uses parts of up to 150 MB. Follow the manifest and preparation script for that release; do not mix files from different versions. Earlier applications predate the current SQLite profile storage, so use a separate profile when testing historical versions.

Rebuilt historical folders are temporary and are removed locally only after remote assets are verified. Current v1.3.0 packages, installed profile data, recordings and downloaded models are retained. Future cleanup of old local builds must not delete GitHub releases or tags.
