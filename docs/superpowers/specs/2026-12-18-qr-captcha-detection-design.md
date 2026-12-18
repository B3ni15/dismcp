# QR CAPTCHA Detection and User Guidance

**Date:** 2026-12-18  
**Status:** Design for review  
**Scope:** Detect Discord CAPTCHA challenges during QR-login ticket exchange and explain the blocker in dismcp's login UI. Do not render or submit a CAPTCHA solution.

## Context

The QR flow obtains a ticket from Discord's remote-auth gateway and exchanges it at Discord's `remote-auth/login` endpoint. `QrSession.exchangeTicket()` currently treats a non-2xx response or a response without `encrypted_token` as a generic exchange error. The login page then shows that error in its QR status area. If Discord returns a CAPTCHA challenge, its cause is not identified for the user.

## Goals

- Recognize a CAPTCHA challenge returned by the remote-auth ticket-exchange endpoint, without depending on a particular CAPTCHA provider or the text in `captcha_key`.
- Return a stable, non-sensitive challenge indicator with a plain-language explanation so the QR login page can display the actual reason instead of a generic error.
- Preserve the existing single-use, in-memory QR-session model and the existing option to start a fresh QR attempt.
- Give the user a safe next step: complete any security prompt directly in Discord's official app/site, then return and try a fresh QR. Make no guarantee that this will clear the challenge.
- Avoid displaying or forwarding challenge secrets/metadata that are not needed for this notice.

## Non-goals and safety boundary

- Do not embed an hCaptcha/reCAPTCHA widget, load a CAPTCHA provider script, or collect a CAPTCHA response.
- Do not send CAPTCHA solution tokens, CAPTCHA headers, challenge metadata, or retries to Discord's remote-auth endpoint.
- Do not automate, proxy, or otherwise work around Discord's anti-abuse checks.
- Do not change token-paste authentication, MCP tools, or unrelated login behavior.

## Proposed behavior

1. On a non-success response from the ticket-exchange endpoint, parse the response body as JSON when possible.
2. Detect a CAPTCHA response by the presence of a `captcha_key` field, independent of status text or CAPTCHA provider. Do not store or return `captcha_sitekey`, `captcha_rqdata`, `captcha_rqtoken`, `captcha_session_id`, or the raw response body.
3. Mark the QR session as an error with a stable `error_code` such as `captcha_required` and a static user-facing message. The session is cleaned up as it is for other terminal errors; there is no retry of the blocked exchange.
4. Return the error code and message in the normal QR status JSON snapshot. The browser recognizes the code and displays an accessible, clearly labeled CAPTCHA notice in the QR-login pane. It states that Discord requires a CAPTCHA and that dismcp cannot continue this QR attempt; the user may complete any prompt directly in the official Discord app/site and then start a new QR attempt. If the challenge persists, the UI should say QR login may remain unavailable.
5. Keep the existing “New QR code” action available. Existing generic errors, expiration, cancellation, and successful one-time token delivery remain unchanged.

## Data flow and components

- `src/qr/session.ts`: safely classify the ticket-exchange response and produce a terminal CAPTCHA error without retaining challenge response fields.
- `src/qr/gateway.ts` (or a small adjacent helper): expose a pure CAPTCHA-response predicate for focused unit tests; do not expose CAPTCHA-solving protocol helpers.
- `public/app.js`: branch on the stable `error_code` and update QR status/notice content using static text and `textContent`.
- `public/index.html` / `public/styles.css`: provide an accessible notice region consistent with the existing login panel. Avoid inline styles/scripts and third-party CAPTCHA assets.
- `tests/`: cover challenge detection, absence of sensitive metadata in the QR API snapshot, and UI-facing error mapping, plus non-CAPTCHA exchange failure and normal successful exchange regressions.

## Security and privacy

The challenge response body is untrusted input. Classification uses only the presence of the expected challenge marker. The returned status contains a fixed code and fixed explanatory text; raw body content and CAPTCHA metadata are discarded. No challenge values are logged, persisted, rendered as HTML, or sent to the browser. The QR session continues to close its WebSocket and clear keys on terminal errors.

## Acceptance criteria

- A ticket-exchange response containing `captcha_key` produces `status: "error"` and `error_code: "captcha_required"` in QR status responses.
- The login page tells the user Discord requested a CAPTCHA, explains this QR attempt cannot continue, and presents the existing fresh-QR action.
- CAPTCHA metadata, raw response text, and any CAPTCHA solution are absent from returned JSON and client-side UI.
- A non-CAPTCHA error remains a generic QR login error; a successful exchange still delivers the token only once.
- No external CAPTCHA scripts/widgets are added; CSP remains unchanged.
- Tests, typecheck, and deploy dry-run pass; the local UI and live error response are smoke-tested before deployment.

## Open review note

This feature reports the CAPTCHA requirement; it does not display the CAPTCHA challenge itself or claim that completing a prompt elsewhere will guarantee the QR flow succeeds. Discord may continue to block remote authentication.
