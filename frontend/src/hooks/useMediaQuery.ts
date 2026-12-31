import { useSyncExternalStore } from "react";

/**
 * SSR-safe reactive CSS media query hook backed by window.matchMedia.
 * Avoids dual-mounting heavy desktop and mobile DOM trees simultaneously.
 */
export function useMediaQuery(query: string, defaultMatches = true): boolean {
	return useSyncExternalStore(
		(onStoreChange) => {
			if (
				typeof window === "undefined" ||
				typeof window.matchMedia !== "function"
			) {
				return () => {};
			}
			const mql = window.matchMedia(query);
			mql.addEventListener("change", onStoreChange);
			return () => mql.removeEventListener("change", onStoreChange);
		},
		() => {
			if (
				typeof window === "undefined" ||
				typeof window.matchMedia !== "function"
			) {
				return defaultMatches;
			}
			return window.matchMedia(query).matches;
		},
		() => defaultMatches,
	);
}
