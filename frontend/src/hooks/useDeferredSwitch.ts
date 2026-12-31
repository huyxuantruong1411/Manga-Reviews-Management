import { startTransition, useEffect, useState } from "react";

export interface UseDeferredSwitchOptions {
	enabled?: boolean;
	minSkeletonMs?: number;
}

export interface UseDeferredSwitchResult<T> {
	renderedKey: T;
	isSwitching: boolean;
}

function getEffectiveSkeletonDelay(minSkeletonMs: number): number {
	if (typeof document === "undefined") return 0;
	const motionAttr = document.documentElement.dataset.motion;
	if (motionAttr === "off") return 0;
	if (
		motionAttr !== "full" &&
		typeof window !== "undefined" &&
		typeof window.matchMedia === "function" &&
		window.matchMedia("(prefers-reduced-motion: reduce)").matches
	) {
		return 0;
	}
	if (motionAttr === "subtle") {
		return Math.min(minSkeletonMs, 55);
	}
	return minSkeletonMs;
}

/**
 * Paint-first deferred view/tab switch hook.
 * Immediately exposes `isSwitching = true` on Frame 0 so lightweight skeleton UI
 * and sliding tab indicators paint at 60fps before React mounts heavy subtrees
 * inside a cancellable `startTransition`.
 */
export function useDeferredSwitch<T>(
	targetKey: T,
	options: UseDeferredSwitchOptions = {},
): UseDeferredSwitchResult<T> {
	const { enabled = true, minSkeletonMs = 90 } = options;
	const [renderedKey, setRenderedKey] = useState<T>(targetKey);

	const isSwitching = enabled && targetKey !== renderedKey;

	useEffect(() => {
		if (!enabled) {
			if (targetKey !== renderedKey) {
				setRenderedKey(targetKey);
			}
			return;
		}
		if (targetKey === renderedKey) return;

		const delay = getEffectiveSkeletonDelay(minSkeletonMs);
		let timerId: number | undefined;
		const rafId = window.requestAnimationFrame(() => {
			if (delay <= 0) {
				startTransition(() => {
					setRenderedKey(targetKey);
				});
				return;
			}
			timerId = window.setTimeout(() => {
				startTransition(() => {
					setRenderedKey(targetKey);
				});
			}, delay);
		});

		return () => {
			window.cancelAnimationFrame(rafId);
			if (timerId !== undefined) {
				window.clearTimeout(timerId);
			}
		};
	}, [targetKey, renderedKey, enabled, minSkeletonMs]);

	return { renderedKey, isSwitching };
}
