# Frontend API cache

`apiCache.ts` installs one fetch wrapper for the app. API `GET` requests receive a short in-memory cache and concurrent identical reads share one network request. Successful API writes invalidate cached reads.

## Storage and freshness

- Protected API responses are partitioned by a hash of the authorization header and stay in memory for five seconds. They are never written to device storage and are not served stale after an error.
- Public announcements stay fresh for one minute and can be served stale for up to five more minutes during a network failure.
- Public health-center data stays fresh for one hour and may be served stale for six more hours during a network failure.
- Public Pateros population data stays fresh for six hours and may be served stale for up to seven days during a network failure.
- Only those three public endpoints are persisted in AsyncStorage. The cache stores response bodies up to 1 MB.

## Exclusions and controls

Authentication, chat, notifications, movie reservations, and seat availability bypass caching. External requests and streamed LOLO chat requests also bypass the cache. Callers can force a network read with `cache: 'no-store'` or a `Cache-Control: no-cache` request header.

Successful `POST`, `PUT`, `PATCH`, and `DELETE` requests to the configured API clear both memory and persisted API cache entries. Logging out clears protected in-memory entries.
