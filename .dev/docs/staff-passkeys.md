# Staff sign-in and recovery

All four staff roles use a discoverable passkey. Only the verified sign-in assertion creates a workspace session. The staff member’s device handles user verification. The app stores a public key, credential ID, signature counter and hashed emergency codes. One active passkey is supported per account. Changing the site hostname requires a recovery plan before cutover.

## Access rules

| State | Permitted next step |
| --- | --- |
| Invited or reset | Use the single-use 24-hour password and five-minute email code. |
| Existing password account | Verify the existing password and any previously required email factor. |
| Setup in progress | Resume in the same browser for up to 15 minutes. Temporary credentials require a new password before registration. |
| Registered | Sign in using the passkey. A password alone cannot open the workspace or start another registration. |
| Sensitive action | Verify the same account’s passkey for a ten-minute window bound to that session. Existing role and requisition checks still apply. |
| Lost passkey | Another administrator verifies identity and resets access. Administrators can also use a one-time offline code plus password or email verification. |
| Disabled | Deny sign-in, invalidate pending setup and revoke sessions. |

Server-generated WebAuthn challenges expire in two minutes and are consumed before signature verification. Registration binds to the setup cookie. Elevated verification binds to the authenticated session. Origin and relying party are derived from the configured site, independent of incoming host headers.

## Operational checks

Check the sender and public origin before enabling the migration. Roll out the new version with the SQL migration in a coordinated cutover. Legacy sessions cannot continue. Have an administrator register and store recovery codes before onboarding the remaining staff. Abandoning initial setup after consuming a temporary password may require a fresh handoff. The setup cookie grants no access to staff records.

Use the local mail sink and a disposable database for verification. The route tests exercise real signed assertions, invalid origins, absent user verification, stale cookies, replay, cross-session attempts, account resets and emergency recovery. Chrome testing used a virtual authenticator. Test real platform authenticators and production mail delivery before a live launch.

## References

The implementation uses the [SimpleWebAuthn server](https://simplewebauthn.dev/docs/packages/server) and [browser](https://simplewebauthn.dev/docs/packages/browser) packages. The recovery design follows [OWASP guidance on changing authentication factors](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html#changing-mfa-factors).
