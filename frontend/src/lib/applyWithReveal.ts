import { flushSync } from "react-dom";

let activeTransitionSeq = 0;

export function getEventOrigin(
	event?: MouseEvent | React.MouseEvent | KeyboardEvent | React.KeyboardEvent,
): { x: number; y: number } {
	if (
		event &&
		"clientX" in event &&
		typeof event.clientX === "number" &&
		(event.clientX !== 0 || event.clientY !== 0)
	) {
		return { x: event.clientX, y: event.clientY };
	}
	if (
		typeof document !== "undefined" &&
		document.activeElement instanceof HTMLElement
	) {
		const rect = document.activeElement.getBoundingClientRect();
		if (rect.width > 0 || rect.height > 0) {
			return {
				x: rect.left + rect.width / 2,
				y: rect.top + rect.height / 2,
			};
		}
	}
	if (typeof window !== "undefined") {
		return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
	}
	return { x: 0, y: 0 };
}

/**
 * Soft GPU View Transition crossfade when switching theme mode, palette, or layout.
 * Runs synchronously inside startViewTransition callback so old/new snapshots never match.
 * Falls back immediately when View Transitions API is unavailable or motion level is "off".
 */
export async function applyWithReveal(
	apply: () => void,
	_x?: number,
	_y?: number,
	resolvedMotion: "full" | "subtle" | "off" = "full",
): Promise<void> {
	if (typeof document === "undefined" || resolvedMotion === "off") {
		apply();
		return;
	}

	const root = document.documentElement;
	if (typeof document.startViewTransition !== "function") {
		const seq = ++activeTransitionSeq;
		root.classList.add("theme-color-transition");
		apply();
		window.setTimeout(() => {
			if (seq === activeTransitionSeq) {
				root.classList.remove("theme-color-transition");
			}
		}, 300);
		return;
	}

	const seq = ++activeTransitionSeq;
	root.classList.remove("theme-color-transition");
	root.classList.add("theme-switching");

	const transition = document.startViewTransition(() => {
		flushSync(apply);
	});

	const duration = resolvedMotion === "subtle" ? 180 : 280;
	const easing = "cubic-bezier(0.22, 1, 0.36, 1)";

	try {
		await transition.ready;
		root.animate(
			{ opacity: [1, 0] },
			{
				duration,
				easing,
				fill: "both",
				pseudoElement: "::view-transition-old(root)",
			},
		);
		root.animate(
			{ opacity: [0, 1] },
			{
				duration,
				easing,
				fill: "both",
				pseudoElement: "::view-transition-new(root)",
			},
		);
		await transition.finished;
	} catch {
		// Silently ignore aborted transitions when switching themes rapidly.
	} finally {
		if (seq === activeTransitionSeq) {
			root.classList.remove("theme-switching");
		}
	}
}
