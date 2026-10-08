# Email and calendar account setup

Workfolio connects Gmail/Google Calendar and Outlook/Hotmail/Microsoft 365 using Authorization Code + S256 PKCE in your default browser. Register your own applications first. Client configuration lives only in Electron's main process. Users choose their identity in the browser; the optional email field is a login hint, not proof of identity.

Yahoo is intentionally unavailable until its restricted developer permissions and an approved desktop OAuth flow are established. There is no password fallback or simulated connection.

## Configuration

In **Settings > OAuth applications**, select Google or Microsoft, enter the registered client ID and Google Desktop secret or Microsoft tenant, and press **Save OAuth settings**. Changes apply immediately. Secrets are encrypted with OS-backed storage in `oauth-applications.enc`; the renderer only receives a saved-secret flag, never the stored secret. Leave the secret field blank to retain it for the same client ID, or select Remove to clear it. A changed Google client ID requires entering its own secret. A blank client ID disables new connections. Existing accounts retain independent credentials.

**Check configuration** validates input format, reaches the fixed provider discovery endpoint, tests the IPv4 loopback listener, and checks OS encryption. It cannot prove a client registration or consent is valid. **Test sign-in** performs the real browser OAuth + PKCE flow and connects the chosen account after consent, starting background sync. Errors appear in the app; Cancel sign-in stops the pending flow.

Environment variables inherited by `npm start`, or a private `oauth-config.json` in the application data directory, remain supported as bootstrap configuration. UI settings take precedence per provider. The app does not automatically load `.env` files. Restart after changing environment/file bootstrap configuration. Never commit credentials; the repository ignores the private configuration files and `.env` files.

```powershell
$env:WORKFOLIO_GOOGLE_CLIENT_ID = '<your Google Desktop client ID>'
$env:WORKFOLIO_GOOGLE_CLIENT_SECRET = '<client secret from the Desktop registration>'
$env:WORKFOLIO_MICROSOFT_CLIENT_ID = '<your Microsoft application client ID>'
$env:WORKFOLIO_MICROSOFT_TENANT = 'common'
npm start
```

Alternatively, use this structure in the private application-data `oauth-config.json`:

```json
{
  "google": { "clientId": "<desktop client ID>", "clientSecret": "<desktop client secret>" },
  "microsoft": { "clientId": "<application client ID>", "tenant": "common" }
}
```

Without saved UI settings, environment values override file values. `common` supports organizational and personal Microsoft accounts when the registration permits both. Use an organization tenant ID/domain if your deployment intentionally permits only that tenant. Google desktop client secrets are application configuration, not a substitute for PKCE or a confidential-client security boundary. Prefer environment configuration for this value; if you use the JSON file, protect it with your user account's filesystem permissions.

Settings → Connected accounts reports missing configuration. Once configured, Add account offers Google or Microsoft, an optional address, and a workspace profile. Sign-in opens the system browser. Use Cancel sign-in if necessary; the callback expires after five minutes. Add more accounts by repeating the flow and selecting another identity. Re-adding the same provider identity updates its existing account rather than creating a duplicate. Reconnect must authorize the original identity.

## Google registration

1. Create a Google Cloud project and enable **Gmail API** and **Google Calendar API**.
2. Configure Google Auth Platform branding/audience and consent. During external-app testing, add each test account as a test user. For an internal app, accounts must meet your organization's audience policy.
3. Create an OAuth client of type **Desktop app**, and obtain its client ID and desktop client secret. Do not substitute a Web, Android, or Chrome-extension client.
4. Configure these requested scopes:
   - `openid`, `email`
   - `https://www.googleapis.com/auth/gmail.modify`
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
5. Save the client in Settings > OAuth applications. Google desktop authorization uses a loopback listener bound to `127.0.0.1` on a random available port, with redirect `http://127.0.0.1:<port>/oauth/callback`. Desktop loopback redirects support dynamically assigned ports; you do not register a fixed port as a Web-app redirect.

The app requests offline access and consent, checks state, and exchanges the code with its original redirect and PKCE verifier. Tokens are refreshed without prompting while the grant remains valid. Google permits loopback redirects for desktop clients. See [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app) and [desktop loopback support](https://developers.google.com/identity/protocols/oauth2/resources/loopback-migration).

`gmail.modify` enables reading, marking messages read, and sending; a separate Gmail password or full IMAP scope is not requested. It is a restricted Gmail scope. Public distribution requires the relevant Google verification, and potentially security assessment, for your actual use/storage of restricted data. Testing-mode grants and revoked or expired refresh tokens can require Reconnect. See [Gmail OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) and [Google OAuth policies](https://developers.google.com/identity/protocols/oauth2/policies).

## Microsoft registration

1. In Microsoft Entra, register an application. To support Microsoft 365 plus Outlook/Hotmail, choose accounts in any organizational directory **and personal Microsoft accounts**.
2. Under Authentication, add the **Mobile and desktop applications** platform. Register exactly `http://localhost/oauth/callback` as a public/native redirect. Do not register this callback as a SPA or confidential Web client.
3. If the portal does not let you add that URI, configure the public-client/native redirect list in the application manifest. Enable public-client behavior for the desktop registration. No Microsoft client secret is used.
4. Add delegated Microsoft Graph permissions: `User.Read`, `Mail.ReadWrite`, `Mail.Send`, `Calendars.ReadWrite`. The OAuth request also includes `openid`, `email`, and `offline_access`.
5. Grant administrator consent where tenant policy requires it. Save the client ID and `common` or your approved tenant in Settings > OAuth applications.

The app binds its listener to IPv4 `127.0.0.1` but uses `http://localhost:<random-port>/oauth/callback` in Microsoft authorization. Microsoft ignores the port for registered localhost redirects; it does not generally ignore ports for arbitrary `127.0.0.1` redirects. Keep the path and public-client platform identical. A fixed registration of `http://127.0.0.1/callback` does not match this implementation. If local policy resolves localhost only to IPv6, adjust that policy to permit IPv4 loopback for this desktop callback. See [Microsoft redirect rules](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url) and [Authorization Code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow).

## Yahoo approval gate

Register a Yahoo developer application and request the restricted **mail and calendar** developer permissions for your intended use. Ordinary Yahoo sign-in/OpenID profile permission does not authorize mail, SMTP, or calendars. See [Sign in with Yahoo](https://developer.yahoo.com/sign-in-with-yahoo/).

Before enabling `providers/yahoo.ts`, obtain written/provider-dashboard approval for:

- The exact granted scopes and resource endpoints for your registered application.
- OAuth authentication for IMAP (`imap.mail.yahoo.com:993`) and SMTP (`smtp.mail.yahoo.com:465` or approved STARTTLS endpoint), using the provider's documented OAuth SASL mechanism over verified TLS.
- CalDAV authorization at the approved Yahoo endpoint, including whether bearer OAuth is supported for your grant. Do not infer CalDAV access from a mail grant.
- A desktop redirect URI and Authorization Code + PKCE support for that client. A loopback port exemption or custom URI scheme must not be assumed. If Yahoo requires a confidential web client, a proper provider-approved backend/redirect design is needed before exposing a desktop connection.

The current adapter rejects Connect/Reconnect and makes no Yahoo network calls. Its contract can be extended after those details are confirmed. Legacy Yahoo app-password entries migrate to `approval-required`; saved passwords are discarded. Google/Microsoft and Yahoo credentials are never sent to the Python transcription service.

## Storage and synchronization

`communications.sqlite` contains account metadata, workspace profiles and associations, cached inbox messages, calendar snapshots, and sync checkpoints. It contains no OAuth access/refresh tokens or client secrets. Credentials are stored separately per account in `account-credentials/<account-id>.enc`, protected by Electron safeStorage and the operating system: DPAPI on Windows, Keychain on macOS, and a secure keyring on Linux. The unencrypted Linux `basic_text` backend is rejected. Mail/calendar content itself is a local SQLite cache protected by the application-data directory's filesystem permissions. See [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage).

After connecting, synchronization starts in the background. While the app is open, the scheduler checks every 30 seconds and normally refreshes accounts every five minutes. Gmail uses history checkpoints and a paginated full inbox recovery when history expires. Microsoft uses Graph inbox delta/next links. Calendar refreshes cover a rolling 60-day past / 365-day future window and requested month views, following every calendar/event page. Calendar snapshots replace a complete range only after successful fetches, so partial failures retain prior data. See [Gmail sync](https://developers.google.com/workspace/gmail/api/guides/sync) and [Graph message delta](https://learn.microsoft.com/en-us/graph/api/message-delta).

Mail has Load more messages, cached search, and account/profile filters. Reading online caches the full body; offline, already-read bodies and downloaded inbox summaries remain available. Unopened messages may have only a summary offline. The calendar also filters by account/profile. Sync failures affect the individual account and do not discard other accounts' data. Status, last successful complete sync, retry time, and reconnect requirements appear in account settings. Operations requiring network access (sending and creating events) fail visibly while offline; there is no automatic outbox that could send messages unexpectedly.

HTTP rate limits honor Retry-After. Short waits use bounded retries; longer waits become scheduled account retries. Transient GET failures use backoff. Ambiguous send/create POST failures are not automatically repeated. Pagination links must stay inside the provider's approved HTTPS API origin/path; redirects do not receive bearer credentials. See [Graph throttling](https://learn.microsoft.com/en-us/graph/throttling).

Disconnect cancels local sync and removes that account's encrypted credentials, messages, calendar cache, checkpoints, and profile associations. Google revocation is attempted, with a clear result if the network fails. Microsoft does not offer an equivalent scoped application-token revocation endpoint here; remove the app's permissions through your Microsoft account or organization portal if desired. Disconnecting one account never revokes all organizational user sessions.

Existing `accounts.enc` connections migrate once into SQLite and separate encrypted credential files. Migration preserves Google/Microsoft refresh credentials; it does not copy passwords to the renderer or database. The old encrypted vault is removed only after migration finishes durably.

## Local testing

```powershell
npm run build
npm test
node scripts/communications-smoke.cjs
node scripts/oauth-settings-smoke.cjs
```

The automated suite uses explicitly test-only provider HTTP fixtures, real loopback callbacks, real Electron IPC, real OS encryption, and real SQLite. It checks PKCE/state, permission refusal, refresh rotation, pagination/delta behavior, rate-limit handling, offline persistence, account isolation, Yahoo gating, filtering, and disconnect. It does not claim that fixtures validate provider registration or production consent.

For live testing, configure your real registrations, connect one Google and one Microsoft test account, add a second account from a provider, and confirm account/profile filtering and background Last Synced updates. Read a message and revisit it without connectivity. Restore connectivity and press Sync. Reconnect should retain the same account ID and identity. Disconnect should remove only that account's local cache. Send a test email or create an event only when you explicitly intend those real actions. Verify Google grant removal or Microsoft permission removal in the respective account portal. No live provider connection can be validated without your registrations and interactive consent.

## Main-process architecture

- `config.ts`: private provider configuration; public availability flags only.
- `oauth.ts`: PKCE, state/host/path checked callback, token exchange/refresh/revocation, cancel/timeout.
- `credentials.ts`: per-account OS-encrypted credential storage.
- `accounts.ts`: identity-bound accounts, refresh single-flight, reconnect/disconnect and migration.
- `providers/`: Google, Microsoft, and the Yahoo approval gate.
- `sync.ts`: reusable mail/calendar synchronization and scheduling.
- `store.ts`: SQLite transactions, cache queries, checkpoint persistence and account cascade removal.
- `profiles.ts`: profile-account associations shared by inbox/calendar queries.
- `electron/communications.ts`: small validated IPC handlers, registered through the existing workspace.

The renderer only receives public account metadata and cached mail/calendar data. Existing main-process IPC sender validation rejects other frames/windows. OAuth configuration, authorization codes, PKCE verifiers and tokens never cross the preload API.
