import { useCallback, useEffect, useRef, useState } from "react";
import { useAppearance } from "@/hooks/useAppearance";

export interface UseDelayedHoverOptions {
	enterDelayMs?: number;
	leaveDelayMs?: number;
}

export interface UseDelayedHoverResult<T> {
	hovered: T | null;
	onEnter: (value: T) => void;
	onLeave: () => void;
	clearImmediate: () => void;
}

/**
 * Stabilizes pointer hover transitions for charts, heatmaps, and legends.
 * - Initial hover waits briefly (`enterDelayMs`) to avoid flashing on stray sweeps.
 * - Moving directly between items updates immediately for fluid gliding.
 * - Leaving waits briefly (`leaveDelayMs`) so crossing gaps does not strobe back to idle.
 * - Respects `appearance.motion` (`full` / `subtle` / `off`).
 */
export function useDelayedHover<T>(
	options?: UseDelayedHoverOptions,
): UseDelayedHoverResult<T> {
	const { resolvedMotion } = useAppearance();

	const enterDelayMs =
		options?.enterDelayMs ??
		(resolvedMotion === "off" ? 0 : resolvedMotion === "subtle" ? 40 : 55);
	const leaveDelayMs =
		options?.leaveDelayMs ??
		(resolvedMotion === "off" ? 0 : resolvedMotion === "subtle" ? 80 : 115);

	const [hovered, setHovered] = useState<T | null>(null);
	const hoveredRef = useRef<T | null>(null);
	const enterTimerRef = useRef<number | null>(null);
	const leaveTimerRef = useRef<number | null>(null);

	useEffect(() => {
		hoveredRef.current = hovered;
	}, [hovered]);

	const clearTimers = useCallback(() => {
		if (enterTimerRef.current !== null) {
			window.clearTimeout(enterTimerRef.current);
			enterTimerRef.current = null;
		}
		if (leaveTimerRef.current !== null) {
			window.clearTimeout(leaveTimerRef.current);
			leaveTimerRef.current = null;
		}
	}, []);

	useEffect(() => clearTimers, [clearTimers]);

	const onEnter = useCallback(
		(value: T) => {
			clearTimers();
			if (hoveredRef.current !== null || enterDelayMs === 0) {
				hoveredRef.current = value;
				setHovered(value);
				return;
			}
			enterTimerRef.current = window.setTimeout(() => {
				enterTimerRef.current = null;
				hoveredRef.current = value;
				setHovered(value);
			}, enterDelayMs);
		},
		[clearTimers, enterDelayMs],
	);

	const onLeave = useCallback(() => {
		if (enterTimerRef.current !== null) {
			window.clearTimeout(enterTimerRef.current);
			enterTimerRef.current = null;
		}
		if (hoveredRef.current === null) return;
		if (leaveDelayMs === 0) {
			hoveredRef.current = null;
			setHovered(null);
			return;
		}
		if (leaveTimerRef.current !== null) {
			window.clearTimeout(leaveTimerRef.current);
		}
		leaveTimerRef.current = window.setTimeout(() => {
			leaveTimerRef.current = null;
			hoveredRef.current = null;
			setHovered(null);
		}, leaveDelayMs);
	}, [leaveDelayMs]);

	const clearImmediate = useCallback(() => {
		clearTimers();
		hoveredRef.current = null;
		setHovered(null);
	}, [clearTimers]);

	return { hovered, onEnter, onLeave, clearImmediate };
}
