# Connect email and calendar accounts

Configure your public OAuth app IDs in **Accounts → Provider sign-in configuration**, then save. IDs are stored in the local SQLite settings table. Tokens, Yahoo app passwords, and the optional Google desktop client secret are encrypted using Windows DPAPI, referenced by random IDs, and excluded from the renderer and settings exports.

## Google

1. Create or select a Google Cloud project.
2. Enable **Gmail API** and **Google Calendar API**.
3. Configure the OAuth consent screen. For an external app in testing, add your account under test users.
4. Create an OAuth client with application type **Desktop app**.
5. Copy its client ID into Workfolio Accounts. If the desktop registration includes a client secret, enter it in the optional masked field.
6. Save configuration. Select Google, click **Connect account**, and complete consent in your browser.

Scopes cover identity/email, Gmail modify/send, and Calendar. Workfolio uses PKCE and a temporary loopback callback with a random state. It does not request a password.

[Gmail sync](https://developers.google.com/workspace/gmail/api/guides/sync) and [Google desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app).

## Microsoft

1. Register an application in Microsoft Entra.
2. Choose supported account types that include your intended accounts; personal Outlook requires personal Microsoft account support.
3. Add a **Mobile and desktop applications** redirect URI: **http://localhost/oauth/callback**. Workfolio uses a random loopback port.
4. Enable public client flows where required by the registration.
5. Add delegated permissions **User.Read, Mail.ReadWrite, Mail.Send, Calendars.ReadWrite**, and consent as required by your organization.
6. Save the application/client ID in Workfolio, then connect Microsoft.

No Microsoft client secret belongs in this public desktop app. Work accounts can require administrator approval due to tenant policies.

[Microsoft native authorization code flow](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow).

## Yahoo

Generate an app password in Yahoo Account Security. Choose Yahoo, enter your full email and app password, then connect. Workfolio verifies IMAP and encrypts the password. Mail uses IMAP TLS on port 993 and SMTP TLS on port 465. Calendar uses authenticated CalDAV discovery and calendar queries.

Yahoo invitation responses are not exposed as a dependable CalDAV scheduling API here. Respond in Yahoo Calendar. Calendar availability depends on Yahoo enabling CalDAV/app-password access for the account.

## Sync and cache

Accounts support manual, 1-, 5-, 15-, and 30-minute sync, pause/resume, manual sync, reconnect, and removal. Paused accounts can still sync manually. Removal deletes local mail/calendar caches and credentials, preserving the provider account/messages.

- Gmail initially caches 90 days, then uses history IDs. Expired IDs trigger another bounded initial sync.
- Microsoft mail uses per-folder delta links, including nested folders and immutable message IDs.
- Microsoft primary-calendar sync uses calendarView delta. Other calendars use bounded snapshots and removal reconciliation; Graph v1.0 documents delta for the primary calendar.
- Yahoo initially caches 200 messages per folder, then tracks UID/UIDVALIDITY, flags and expunges. Unchanged cached bodies are not downloaded again.
- Calendar windows initially cover 30 days before today through one year ahead.
- Email search searches the synchronized local cache, 100 messages per page, rather than uncached provider history.

Microsoft inline attachments are capped at 2 MB total in this version; other providers use the 20 MB selection cap. Larger Graph upload sessions are not implemented.

Mailbox actions/event edits write to their provider when explicitly used. HTML mail is sanitized in a sandboxed frame, blocking external images and active content.

## Verification limits

Tests cover persistence/encryption, IPC validation, provider normalization, MIME processing, safe hosts, empty send responses, and no automatic POST retries. Live Google/Microsoft/Yahoo account tests require your registrations/sign-in and have not been performed with your accounts. After configuring IDs, check connection, manual sync, a draft, and a calendar edit.
