# Commit messages

Prefix every new commit message with the current version from `package.json`, for example `v1.3.9 Add recording file format settings`. Update the prefix whenever the application version changes.

# Releases

Push source changes for each version. Publish release binaries when the user requests a release. Local build cleanup must preserve running app folders and must never delete GitHub releases or tags.
