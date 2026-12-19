# Job Links from ChatGPT

Connect your separate intake spreadsheet to an existing Workfolio profile. Workfolio reads columns B–F from the chosen tab and passes them through the same importer as **Copy clipboard**. It keeps Job Titles, Company Name, Job Link, Job Description, and Resume Recommendation together. Link labels and tracked versions of the same URL are handled by the import, and the system clipboard stays available for other work.

Each profile has one saved source route. Multiple profiles can use different tabs or separate spreadsheets. If the source URL includes a tab `gid`, Workfolio can use that tab. Otherwise, name the tab when the source spreadsheet has more than one. Share the source with the Google service account already assigned to the destination profile. Viewer access is enough for the source. The profile keeps its existing Workfolio destination sheet.

## Connect privately

1. In PowerShell, set a local token for Workfolio and start a fresh Workfolio process from that session. The MCP listener starts only when `WORKFOLIO_MCP_TOKEN` is set. It listens at `http://127.0.0.1:47451/mcp` by default.

   ```powershell
   $env:WORKFOLIO_MCP_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"
   ```

2. Create a Secure MCP Tunnel in the OpenAI Platform and associate it with the ChatGPT workspace you will use. Set `CONTROL_PLANE_API_KEY` in the tunnel client's environment using a runtime key with tunnel access. Use the same local Workfolio token in the tunnel client's environment. Run the following after setting `$env:CONTROL_PLANE_TUNNEL_ID` to your tunnel ID. The extra header is attached locally by the tunnel client. [Secure MCP Tunnel setup](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Tunnel client settings](https://github.com/openai/tunnel-client/blob/master/docs/configuration.md)

   ```powershell
   $env:MCP_EXTRA_HEADERS = 'X-Workfolio-MCP-Token: env:WORKFOLIO_MCP_TOKEN'
   $env:MCP_OAUTH_DISCOVERY = 'disabled'
   tunnel-client init --sample sample_mcp_remote_no_auth --profile workfolio --tunnel-id $env:CONTROL_PLANE_TUNNEL_ID --mcp-server-url http://127.0.0.1:47451/mcp
   tunnel-client doctor --profile workfolio --explain
   tunnel-client run --profile workfolio
   ```

3. In ChatGPT on the web, add a private custom MCP server with **Tunnel** as the connection and select this tunnel. Test by asking ChatGPT to list your Workfolio Job Links profiles. Availability depends on your workspace's plugin controls. [Connect from ChatGPT](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels#connect-from-chatgpt)

## Tell ChatGPT where the jobs go

> Route jobs from this Google Sheet's Engineering tab to my Engineering profile every day at 8 AM Pacific. Read columns B–F and run the Copy clipboard workflow after importing new jobs. Start from row 2.

For a one-off import, ask to run the saved route for a specific date. A daily route uses the profile's current date and runs at or after the chosen time. Workfolio skips URLs it already imported through that route or finds in the destination's current or archived Links. When new rows are imported, the optional workflow queues unfinished jobs for that date and uses the profile's saved workflow options, including whether to remove jobs marked Not Valid.

Keep Workfolio running on the Windows computer, including in the tray if configured. Once saved, the daily route runs locally without ChatGPT or the tunnel client. If Workfolio starts later on the same day, it can catch up on that day's run. Ask ChatGPT to pause a daily route to stop automatic imports and keep manual runs available.
