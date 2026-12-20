# Going live

Sending wrong conversions teaches the ad platforms the wrong thing, so live mode comes last.

1. **Mock.** `SEND_MODE=mock`. Post a few events and a signed test order. Check the responses: `delivered`, `blocked` with the consent reason, or `skipped` with the missing field.
2. **Test.** `SEND_MODE=test` with `META_TEST_EVENT_CODE` from Events Manager → Test events. Meta shows the events there without counting them. Google Ads checks each upload with `validateOnly` and records nothing. GA4 events go to the validation endpoint and are not stored. Place one real order and send one real form. Check:
   - the event appears in Meta's Test events with the same event ID as the pixel's, marked as deduplicated
   - no Google request ends in the dead-letter store (`GET /health` shows the count)
   - the server log shows `blocked` for an order placed with ads consent refused
3. **Live.** Remove `META_TEST_EVENT_CODE` (live mode will not start with it) and set `SEND_MODE=live`. Over the next days, watch Meta's event match quality and Google's conversion diagnostics, and compare conversions with the shop's order count.
4. **Every week.** If `/health` shows dead letters, fix the cause and call `POST /replay` with `Authorization: Bearer <ADMIN_TOKEN>`.
