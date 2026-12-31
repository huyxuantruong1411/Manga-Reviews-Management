import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	DefaultTooltipContent,
	type TooltipContentProps,
	type TooltipPayload,
	type TooltipValueType,
} from "recharts";

type TooltipPhase = "idle" | "entering" | "visible" | "exiting";
type TooltipNameType = number | string;

interface TooltipSnapshot {
	payload: TooltipPayload;
	label: string | number | undefined;
}

interface MotionTimings {
	enterDelayMs: number;
	leaveDelayMs: number;
	exitDurationMs: number;
}

function getMotionTimings(): MotionTimings {
	let level: "full" | "subtle" | "off" = "full";
	if (typeof document !== "undefined") {
		const attr = document.documentElement.dataset.motion;
		if (attr === "full" || attr === "subtle" || attr === "off") {
			level = attr;
		} else if (
			typeof window !== "undefined" &&
			typeof window.matchMedia === "function" &&
			window.matchMedia("(prefers-reduced-motion: reduce)").matches
		) {
			level = "off";
		}
	}
	if (level === "off") {
		return { enterDelayMs: 0, leaveDelayMs: 0, exitDurationMs: 0 };
	}
	if (level === "subtle") {
		return { enterDelayMs: 45, leaveDelayMs: 65, exitDurationMs: 120 };
	}
	return { enterDelayMs: 65, leaveDelayMs: 90, exitDurationMs: 170 };
}

/**
 * Wraps Recharts' `DefaultTooltipContent` with calm delayed entry,
 * seamless point-to-point gliding, and graceful exit fade-out.
 *
 * Critical Recharts invariant: renders the DOM shell on frame 1 when active
 * (`data-state="entering"`, opacity 0) so `useElementOffset` measures exact
 * bounding-box dimensions before fading in.
 */
export function SmoothChartTooltipContent(
	props: TooltipContentProps<TooltipValueType, TooltipNameType>,
): React.JSX.Element | null {
	const [phase, setPhase] = useState<TooltipPhase>("idle");
	const [cachedSnapshot, setCachedSnapshot] = useState<TooltipSnapshot | null>(
		null,
	);
	const [dismissedCoord, setDismissedCoord] = useState<{
		x: number;
		y: number;
	} | null>(null);

	const enterTimerRef = useRef<number | null>(null);
	const leaveTimerRef = useRef<number | null>(null);
	const exitTimerRef = useRef<number | null>(null);
	const phaseRef = useRef<TooltipPhase>("idle");

	useEffect(() => {
		phaseRef.current = phase;
	}, [phase]);

	const clearTimers = useCallback(() => {
		if (enterTimerRef.current !== null) {
			window.clearTimeout(enterTimerRef.current);
			enterTimerRef.current = null;
		}
		if (leaveTimerRef.current !== null) {
			window.clearTimeout(leaveTimerRef.current);
			leaveTimerRef.current = null;
		}
		if (exitTimerRef.current !== null) {
			window.clearTimeout(exitTimerRef.current);
			exitTimerRef.current = null;
		}
	}, []);

	useEffect(() => clearTimers, [clearTimers]);

	const hasLiveData = Boolean(
		props.active && props.payload && props.payload.length > 0,
	);
	const coordX = props.coordinate?.x;
	const coordY = props.coordinate?.y;

	const isDismissed = Boolean(
		dismissedCoord &&
			coordX !== undefined &&
			coordY !== undefined &&
			dismissedCoord.x === coordX &&
			dismissedCoord.y === coordY,
	);

	// Reset dismissal once pointer leaves or moves to another coordinate
	useEffect(() => {
		if (!dismissedCoord) return;
		if (
			!hasLiveData ||
			coordX === undefined ||
			coordY === undefined ||
			dismissedCoord.x !== coordX ||
			dismissedCoord.y !== coordY
		) {
			setDismissedCoord(null);
		}
	}, [dismissedCoord, hasLiveData, coordX, coordY]);

	const effectiveLive = hasLiveData && !isDismissed;

	// Escape key dismisses tooltip immediately
	useEffect(() => {
		if (phase === "idle" && !effectiveLive) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				clearTimers();
				if (coordX !== undefined && coordY !== undefined) {
					setDismissedCoord({ x: coordX, y: coordY });
				}
				phaseRef.current = "idle";
				setPhase("idle");
				setCachedSnapshot(null);
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [phase, effectiveLive, coordX, coordY, clearTimers]);

	// Transition state machine
	useEffect(() => {
		const timings = getMotionTimings();

		if (effectiveLive) {
			if (leaveTimerRef.current !== null) {
				window.clearTimeout(leaveTimerRef.current);
				leaveTimerRef.current = null;
			}
			if (exitTimerRef.current !== null) {
				window.clearTimeout(exitTimerRef.current);
				exitTimerRef.current = null;
			}
			setCachedSnapshot({
				payload: props.payload,
				label: props.label,
			});

			const currentPhase = phaseRef.current;
			if (currentPhase === "visible") return;
			if (currentPhase === "exiting" || timings.enterDelayMs === 0) {
				if (enterTimerRef.current !== null) {
					window.clearTimeout(enterTimerRef.current);
					enterTimerRef.current = null;
				}
				phaseRef.current = "visible";
				setPhase("visible");
				return;
			}

			if (currentPhase === "idle") {
				phaseRef.current = "entering";
				setPhase("entering");
			}
			if (enterTimerRef.current === null) {
				enterTimerRef.current = window.setTimeout(() => {
					enterTimerRef.current = null;
					phaseRef.current = "visible";
					setPhase("visible");
				}, timings.enterDelayMs);
			}
			return;
		}

		// Not live
		if (enterTimerRef.current !== null) {
			window.clearTimeout(enterTimerRef.current);
			enterTimerRef.current = null;
		}

		const currentPhase = phaseRef.current;
		if (currentPhase === "idle" || currentPhase === "exiting") {
			if (currentPhase === "idle" && cachedSnapshot !== null) {
				setCachedSnapshot(null);
			}
			return;
		}

		if (currentPhase === "entering") {
			// Brushed past before enter delay finished — abort silently with zero flash
			phaseRef.current = "idle";
			setPhase("idle");
			setCachedSnapshot(null);
			return;
		}

		// Currently visible — wait grace period then fade out cleanly
		if (timings.leaveDelayMs === 0 && timings.exitDurationMs === 0) {
			phaseRef.current = "idle";
			setPhase("idle");
			setCachedSnapshot(null);
			return;
		}

		if (leaveTimerRef.current === null) {
			leaveTimerRef.current = window.setTimeout(() => {
				leaveTimerRef.current = null;
				phaseRef.current = "exiting";
				setPhase("exiting");
				exitTimerRef.current = window.setTimeout(() => {
					exitTimerRef.current = null;
					phaseRef.current = "idle";
					setPhase("idle");
					setCachedSnapshot(null);
				}, timings.exitDurationMs + 20);
			}, timings.leaveDelayMs);
		}
	}, [effectiveLive, props.payload, props.label, cachedSnapshot]);

	const liveSnapshot: TooltipSnapshot | null = effectiveLive
		? { payload: props.payload, label: props.label }
		: null;
	const displaySnapshot = liveSnapshot ?? cachedSnapshot;

	if ((phase === "idle" && !effectiveLive) || !displaySnapshot) {
		return null;
	}

	const timings = getMotionTimings();
	const effectiveState: Exclude<TooltipPhase, "idle"> =
		phase === "idle"
			? timings.enterDelayMs === 0
				? "visible"
				: "entering"
			: phase;

	return (
		<div
			className="ux-chart-tooltip-shell"
			data-state={effectiveState}
			aria-hidden={effectiveState !== "visible" ? true : undefined}
		>
			<DefaultTooltipContent
				separator={props.separator}
				wrapperClassName={props.wrapperClassName}
				labelClassName={props.labelClassName}
				formatter={props.formatter}
				contentStyle={props.contentStyle}
				itemStyle={props.itemStyle}
				labelStyle={props.labelStyle}
				labelFormatter={props.labelFormatter}
				itemSorter={props.itemSorter}
				accessibilityLayer={props.accessibilityLayer}
				payload={displaySnapshot.payload}
				label={displaySnapshot.label}
			/>
		</div>
	);
}
