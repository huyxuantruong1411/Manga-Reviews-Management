import { useEffect, useRef, useState } from "react";

interface UseCountUpOptions {
	duration?: number;
	decimals?: number;
	enabled?: boolean;
}

/**
 * Smoothly animates a numeric KPI value once from 0 -> target over `duration` ms.
 * Immediately returns the exact target when `enabled` is false (e.g. reduced motion).
 */
export function useCountUp(
	target: number,
	{ duration = 600, decimals = 0, enabled = true }: UseCountUpOptions = {},
): number {
	const [value, setValue] = useState<number>(enabled ? 0 : target);
	const hasAnimatedRef = useRef(false);

	useEffect(() => {
		if (!enabled || hasAnimatedRef.current) {
			setValue(target);
			return;
		}
		hasAnimatedRef.current = true;
		const start = performance.now();
		let rafId = 0;

		const tick = (now: number) => {
			const elapsed = now - start;
			const t = Math.min(1, elapsed / duration);
			const eased = 1 - (1 - t) ** 3;
			const next = target * eased;
			setValue(
				decimals > 0 ? Number(next.toFixed(decimals)) : Math.round(next),
			);
			if (t < 1) {
				rafId = requestAnimationFrame(tick);
			} else {
				setValue(target);
			}
		};

		rafId = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(rafId);
	}, [target, duration, decimals, enabled]);

	return value;
}
