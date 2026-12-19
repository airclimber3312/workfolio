# Job Links from ChatGPT

Connect your separate intake spreadsheet to an existing Workfolio profile. Workfolio reads columns B–F from the chosen tab and passes them through the same importer as **Copy clipboard**. It keeps Job Titles, Company Name, Job Link, Job Description, and Resume Recommendation together. Link labels and tracked versions of the same URL are handled by the import, and the system clipboard stays available for other work.

Each profile has one saved source route. Multiple profiles can use different tabs or separate spreadsheets. If the source URL includes a tab `gid`, Workfolio can use that tab. Otherwise, name the tab when the source spreadsheet has more than one. Share the source with the Google service account already assigned to the destination profile. Viewer access is enough for the source. The profile keeps its existing Workfolio destination sheet.

## Connect privately

1. Create a Secure MCP Tunnel in the OpenAI Platform, associate it with your ChatGPT workspace, and create a runtime key with tunnel access. Download the OpenAI tunnel client for Windows and extract it to a permanent folder. [Secure MCP Tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Tunnel client downloads](https://github.com/openai/tunnel-client/releases)

2. From the Workfolio repository, run this once in PowerShell. Enter the tunnel ID and runtime key when prompted. If the tunnel client is outside your PATH, enter the full path to its executable.

   ```powershell
   powershell -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\setup-job-links-tunnel.ps1
   ```

   The script stores the Workfolio token under your Windows profile and encrypts the OpenAI runtime key for your Windows account. The **Workfolio Job Links Tunnel** task runs in the background at sign-in. It opens Workfolio from the standard install location when found. For a portable installation, add `-WorkfolioPath` followed by the executable's full path. The tunnel waits for Workfolio when you open it manually. To replace an expired runtime key, rerun the script with `-ReplaceRuntimeKey`.

3. Quit and reopen the updated Workfolio once, so it starts its local MCP listener with the saved token. If you already have a tunnel running in PowerShell, stop that session with Ctrl+C so the Windows task takes over. In ChatGPT on the web, add a private custom MCP server with **Tunnel** as the connection and select this tunnel. Test by asking ChatGPT to list your Workfolio Job Links profiles. Availability depends on your workspace's plugin controls. [Connect from ChatGPT](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels#connect-from-chatgpt)

## Tell ChatGPT where the jobs go

> Route jobs from this Google Sheet's Engineering tab to my Engineering profile every day at 8 AM Pacific. Read columns B–F and run the Copy clipboard workflow after importing new jobs. Start from row 2.

For a one-off import, ask to run the saved route for a specific date. A manual run copies the source rows like Copy clipboard. A daily route uses the profile's current date and skips URLs from the route's import history. Workfolio keeps one active import per profile and saves requests that arrive while a profile is busy. It starts them automatically after the active import or workflow finishes. Repeated requests for a date that's already waiting share the queued import. When rows are imported, the optional workflow queues unfinished jobs for that date and uses the profile's saved workflow options.

Ask ChatGPT to run several saved routes together. Workfolio acknowledges the queue immediately, starts the profile imports independently, and submits workflows after the group's imports finish. Ask ChatGPT to list the Job Links import statuses for confirmed counts, workflow submission, and errors.

Keep Workfolio running on the Windows computer, including in the tray if configured. Once saved, the daily route runs locally without ChatGPT or the tunnel client. If Workfolio starts later on the same day, it can catch up on that day's run. Ask ChatGPT to pause a daily route to stop automatic imports and keep manual runs available.
