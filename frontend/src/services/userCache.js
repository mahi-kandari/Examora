// User-specific browser caches must not survive logout or an account switch
// on a shared device. Everything Examora stores for a signed-in user lives
// under an `examora_` / `examora:` key, e.g.:
//   examora_user_origin, examora_user_origin_saved_at (saved location)
//   examora_location_permission
//   examora_notification_consent
//   examora_centre_coords[:v2|:v3|:v4]:<examId>   (all versions)
//   examora_route_plan:v1:/v2:<examId>[:<dest>]   (all versions)
//   examora:avatar:<uid>
// Sweeping by prefix covers future versions of these caches too.
// The only non-sensitive preference kept is the theme.
const KEEP_KEYS = new Set(['examora_theme']);
const CACHE_OWNER_KEY = 'examora_cache_owner_uid';

function isUserCacheKey(key) {
	return (
		typeof key === 'string' &&
		(key.startsWith('examora_') || key.startsWith('examora:')) &&
		!KEEP_KEYS.has(key)
	);
}

function sweepStorage(storage) {
	if (!storage) return;
	try {
		const doomed = [];
		for (let i = 0; i < storage.length; i += 1) {
			const key = storage.key(i);
			if (isUserCacheKey(key)) doomed.push(key);
		}
		doomed.forEach((key) => storage.removeItem(key));
	} catch (err) {
		console.warn('User caches could not be cleared:', err);
	}
}

/** Remove every user-specific Examora cache (theme preference is kept). */
export function clearUserCaches() {
	if (typeof window === 'undefined') return;
	sweepStorage(window.localStorage);
	sweepStorage(window.sessionStorage);
}

/**
 * Record which account the on-device caches belong to. If a different
 * account is now signed in (switch without an explicit logout, e.g. the
 * previous session expired), the previous account's caches are cleared
 * before anything reads them. Call on every auth-state change, before
 * using consent/location/avatar caches.
 */
export function syncCacheOwner(uid) {
	if (typeof window === 'undefined' || !uid) return;
	try {
		const owner = window.localStorage.getItem(CACHE_OWNER_KEY);
		if (owner && owner !== uid) {
			clearUserCaches();
		}
		window.localStorage.setItem(CACHE_OWNER_KEY, uid);
	} catch (err) {
		console.warn('Cache owner could not be recorded:', err);
	}
}
