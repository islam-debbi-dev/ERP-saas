# auth

Total 32 · PASS 26 · FAIL 1 · BLOCKED 0

| Area | Check | Result | Expected | Actual |
|---|---|---|---|---|
| B3. Access tokens | an expired access token is refused (TOKEN_EXPIRED) | PASS |  |  |
| B3. Access tokens | alg "none" and a token signed with another secret are refused | PASS |  |  |
| B3. Access tokens | a valid signature is not enough: the role and the company come from the session row | PASS |  |  |
| B3. Access tokens | the API refuses to start in production with the JWT secret published in .env.example | PASS |  |  |
| B3. Sessions: logout, revocation, password change | logout kills the access token and the refresh token of that session | PASS |  |  |
| B3. Sessions: logout, revocation, password change | a session revoked by the owner dies at once; a seller cannot revoke another user | PASS |  |  |
| B3. Sessions: logout, revocation, password change | a password change closes every other session of the user | PASS |  |  |
| B3. Sessions: logout, revocation, password change | a role change and a deactivation apply to a token already issued | PASS |  |  |
| B3. Invitation and reset links | an invitation link works once | PASS |  |  |
| B3. Invitation and reset links | twenty simultaneous uses of one link: one wins | PASS |  |  |
| B3. Invitation and reset links | an expired link, a replaced link and the link of a deactivated user are refused, with the same answer as an unknown one | PASS |  |  |
| B3. Invitation and reset links | only the hash of a link is stored, and the link is 32 random bytes | PASS |  |  |
| B3. Invitation and reset links | a reset link logs the old password and the old sessions out | PASS |  |  |
| B3. User enumeration and account lock-out | a wrong password and an unknown account get the same answer | PASS |  |  |
| B3. User enumeration and account lock-out | login timing: known 45 ms, unknown 38 ms | INFO |  |  |
| B3. User enumeration and account lock-out | response time does not tell a known account from an unknown one (median of 12 each) | PASS |  |  |
| B3. User enumeration and account lock-out | the lock-out does not tell whether an account exists | PASS |  |  |
| B3. User enumeration and account lock-out | an anonymous visitor cannot lock a user out of his account (the right password still works) | PASS |  |  |
| B3. User enumeration and account lock-out | registration does not tell whether an email is already used | FAIL |  | HTTP 409 {"code":"EMAIL_ALREADY_USED","message":"This email is already used","requestId":"fd1b3aed-e6ac-4893-a17e-6c2f41a36e0a"} |
| B3. Cookies, CSRF, CORS, headers | Set-Cookie: erp_rt=…; Max-Age=2592000; Path=/auth; Expires=Thu, 07 Jan 2027 22:16:37 GMT; HttpOnly; Secure; SameSite=Lax (Secure follows COOKIE_SECURE, false in this local stack and by default) | INFO |  |  |
| B3. Cookies, CSRF, CORS, headers | the refresh cookie is HttpOnly, SameSite=Lax, limited to /auth, and the web answer carries no refresh token | PASS |  |  |
| B3. Cookies, CSRF, CORS, headers | the cookie alone opens no business route (only /auth/refresh reads it) | PASS |  |  |
| B3. Cookies, CSRF, CORS, headers | cross-site form POST /auth/refresh with the cookie: HTTP 403, Access-Control-Allow-Origin: none | INFO |  |  |
| B3. Cookies, CSRF, CORS, headers | a cross-site form cannot use the refresh cookie (Origin is checked, or the body must be JSON) | PASS |  |  |
| B3. Cookies, CSRF, CORS, headers | CORS: only WEB_ORIGIN is allowed, with credentials | PASS |  |  |
| B3. Cookies, CSRF, CORS, headers | CSP default-src 'self';base-uri 'self';font-, HSTS max-age=31536000; includeSubDomains, nosniff nosniff, frame SAMEORIGIN, referrer no-referrer, x-powered-by null | INFO |  |  |
| B3. Cookies, CSRF, CORS, headers | the API sends the helmet headers and no version banner | PASS |  |  |
| B3. Super-admin: TOTP and impersonation | the password alone does not open the super-admin area | PASS |  |  |
| B3. Super-admin: TOTP and impersonation | a TOTP code cannot be used twice | PASS |  |  |
| B3. Super-admin: TOTP and impersonation | a tenant token does not open /admin, and an admin token opens no tenant route | PASS |  |  |
| B3. Super-admin: TOTP and impersonation | impersonation: read 200, write 403 IMPERSONATION_READ_ONLY, chat 403, logout 403, requests journaled 4, start journaled 1, after the admin logged out 401 SESSION_REVOKED | INFO |  |  |
| B3. Super-admin: TOTP and impersonation | impersonation is read-only, written to the platform journal, and ends with the admin session | PASS |  |  |