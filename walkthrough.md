# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Missing Recovery-Code Brute-Force Lockout | `lib/auth/totp.ts` | 253 | Failed recovery code guesses were not counted toward the account lockout threshold or blocked during an active lockout window. | High | Fixed | Checked `totp_locked_until` before evaluating recovery codes and incremented `failed_totp_attempts` on invalid or malformed submissions so repeated guesses trigger the 5-minute lockout. |
| Outbound Target DNS Resolution (SSRF) | `lib/validation/ssrf.ts` | 112 | URL validation checked the domain pattern before sending requests, without verifying the resolved IP address immediately prior to connecting. | Medium | Fixed | Added `assertSafeResolvedTarget` using `dns.lookup(..., { all: true })` inside `lib/supabase/external.ts` to verify resolved IPv4/IPv6 addresses are public before every monitored fetch call. |
| Browser Content Security & Transport Headers | `next.config.ts` | 1 | `Content-Security-Policy`, `Strict-Transport-Security`, `Cross-Origin-Resource-Policy`, and search-indexing restrictions were not configured. | Medium | Fixed | Configured strict CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `connect-src 'self'`), HSTS in production, `X-Robots-Tag: noindex`, API `Cross-Origin-Resource-Policy: same-origin`, and `/robots.ts`. |
| Auth Endpoints Rate & Origin Hardening | `app/api/auth/request-otp/route.ts` | 7 | Authentication endpoints relied solely on per-email challenges without per-IP sliding-window limits or Referer fallback checks on multi-proxy headers. | Medium | Fixed | Added `lib/security/rate-limit.ts` per-IP sliding-window throttling across OTP/TOTP/recovery endpoints and hardened `verifyRequestOrigin` in `lib/auth/session.ts` to normalize comma-separated proxy hosts and verify `Referer`. |
| History Query Allowlists & CSV Formula Edge Cases | `app/api/monitor/history/route.ts` | 7 | Unvalidated status filter values could pass through query parameters, and CSV formula triggers preceded by spaces were not escaped. | Low | Fixed | Added strict status/execution-type/date validation (`400` on invalid filters), escaped leading-whitespace formula triggers (`^\s*[=+\-@\t\r]`), and added `X-Content-Type-Options: nosniff` + `X-Frame-Options: DENY` on CSV downloads. |
| Account Delete Guard Fail-Closed Check | `app/api/accounts/[id]/route.ts` | 83 | The linked-projects count check before deleting an account did not explicitly abort if the count query returned a database error. | Low | Fixed | Added an explicit `countError` check returning HTTP `500` so account deletion fails closed if linked projects cannot be verified. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Secrets & Encryption | `lib/crypto/encryption.ts` | Project API keys and TOTP secrets are encrypted server-side with AES-256-GCM and HKDF-derived domain-separated keys (`ENCRYPTION_KEY`) before database storage and never returned unmasked to the browser. |
| Server-Side Credentials | `lib/env.ts` | All Supabase service keys, Resend keys, encryption keys, and cron secrets reside exclusively in server-only `process.env` variables with zero `NEXT_PUBLIC_` exposure. |
| Authentication & Session Binding | `lib/auth/session.ts` | Two-stage passwordless Email OTP + TOTP MFA issues opaque random tokens stored hashed (`HMAC-SHA256`) in `admin_sessions` using `HttpOnly`, `Secure`, `Partitioned` cookies and constant-time comparisons. |
| CSRF & Cross-Origin Protection | `lib/auth/session.ts` | Every mutating API route enforces both request origin matching and session-bound `X-CSRF-Token` validation. |
| Database Isolation & Queries | `supabase/schema.sql` | All 8 application tables enable Row Level Security and revoke all access from `anon`, `authenticated`, and `public` roles; monitored external databases receive strictly read-only `.select('*').limit(0)` queries. |
| Error Sanitization | `lib/crypto/tokens.ts` | `sanitizeErrorMessage` redacts JWTs, API keys (`sb_`, `re_`, `sbp_`), Bearer headers, and embedded URL credentials before logging or persisting error strings. |

## PoC Verification

### 1. Recovery Code Brute-Force Lockout Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Verification Lockout Enforcement |
| Impact | High |
| Affected File | `lib/auth/totp.ts:253` |
| Test Scenario | Submitting 5 invalid recovery codes (`ZZZZ-ZZZZ-ZZZZ`) followed by a valid recovery code (`ABCD-EFGH-JKLM`) |

#### How It Was Fixed
`verifyAndConsumeRecoveryCode` now shares the persistent lockout counter (`failed_totp_attempts` and `totp_locked_until`) with TOTP verification, blocking guesses after 5 failures for 5 minutes.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Repeated invalid codes arrive at `POST /api/auth/recovery` (`app/api/auth/recovery/route.ts:34`) | Passed into `verifyAndConsumeRecoveryCode` after IP rate-limit & CSRF checks |
| 2 | Mismatched code hits `recordFailure` (`lib/auth/totp.ts:280`) | Increments `failed_totp_attempts`; on attempt 5 sets `totp_locked_until` |
| 3 | Next attempt (even valid code) checks `totp_locked_until` (`lib/auth/totp.ts:266`) | Returns HTTP `429` (**Blocked Safely**) |

#### Conclusion
**Fix Verified** - Repeated invalid recovery code attempts trigger persistent account lockout just like TOTP codes, confirmed by automated tests in `tests/security-hardening.test.ts`.

---

### 2. DNS Resolution SSRF Defense on Outbound Health Checks
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Post-Resolution IP Verification |
| Impact | Medium |
| Affected File | `lib/validation/ssrf.ts:127` |
| Test Scenario | Outbound probe target resolving via DNS to link-local metadata IP `169.254.169.254` |

#### How It Was Fixed
Before any monitored `fetch()` executes in `lib/supabase/external.ts`, `assertSafeResolvedTarget` validates the host pattern and inspects every resolved IP address from `dns.lookup`, aborting if any address is private, loopback, or link-local.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `createMonitoredSupabaseClient` wraps outbound `fetch` (`lib/supabase/external.ts:21`) | Intercepts every PostgREST request URL |
| 2 | Calls `assertSafeResolvedTarget(targetUrl)` (`lib/validation/ssrf.ts:127`) | Resolves DNS and checks each IP with `isPrivateOrReservedIp` |
| 3 | Metadata address `169.254.169.254` matches `169.254.0.0/16` | Throws error before socket connection (**Blocked Safely**) |

#### Conclusion
**Fix Verified** - Outbound monitoring requests cannot reach loopback, private LAN, or cloud metadata IPs even if DNS resolves to an internal address.

---

### 3. Whitespace-Padded CSV Formula Injection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Spreadsheet Formula Injection |
| Impact | Low |
| Affected File | `app/api/monitor/history/route.ts:21` |
| Test Scenario | Exporting a project name containing leading spaces and a formula payload (`"  =1+1"`) |

#### How It Was Fixed
`escapeCsvCell` now checks `/^\s*[=+\-@\t\r]/` so leading spaces cannot hide formula prefixes from spreadsheet applications, and CSV responses include `X-Content-Type-Options: nosniff`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Export value enters `escapeCsvCell` (`app/api/monitor/history/route.ts:21`) | Checked against `/^\s*[=+\-@\t\r]/` |
| 2 | Pattern matches `"  =1+1"` | Prefixed with `'` to produce `"'  =1+1"` |
| 3 | Response returns strict attachment + `nosniff` headers | **Neutralized Safely** |

#### Conclusion
**Fix Verified** - Formula payloads with or without leading whitespace are neutralized as literal text in exported CSV files.
