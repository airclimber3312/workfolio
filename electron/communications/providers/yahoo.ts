/** Yahoo restricted mail/calendar grants and desktop redirect/PKCE support must be approved before enabling this adapter.
 * Never downgrade to passwords, unrestricted system-browser scopes or another provider's tokens. */
export class YahooApprovalRequired extends Error {constructor(){super('Yahoo mail/calendar OAuth is not enabled. Obtain Yahoo approval for restricted mail/calendar scopes and a desktop redirect with PKCE. See docs/account-setup.md.');}}
export class YahooAdapter {
 readonly provider='yahoo' as const;
 readonly enabled=false;
 connect():never{throw new YahooApprovalRequired();}
}
