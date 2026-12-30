import { flushSync } from "react-dom";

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
 * Circular View Transition reveal when switching theme mode/palette.
 * Falls back immediately when View Transitions API is unavailable or motion level !== "full".
 */
export async function applyWithReveal(
	apply: () => void,
	x: number,
	y: number,
	resolvedMotion: "full" | "subtle" | "off",
): Promise<void> {
	if (
		typeof document === "undefined" ||
		typeof document.startViewTransition !== "function" ||
		resolvedMotion !== "full"
	) {
		apply();
		return;
	}

	const root = document.documentElement;
	root.classList.add("theme-switching");
	const transition = document.startViewTransition(() => {
		flushSync(apply);
	});
	try {
		await transition.ready;
		const r = Math.hypot(
			Math.max(x, window.innerWidth - x),
			Math.max(y, window.innerHeight - y),
		);
		root.animate(
			{
				clipPath: [
					`circle(0px at ${x}px ${y}px)`,
					`circle(${r}px at ${x}px ${y}px)`,
				],
			},
			{
				duration: 420,
				easing: "cubic-bezier(.22,1,.36,1)",
				pseudoElement: "::view-transition-new(root)",
			},
		);
		await transition.finished;
	} finally {
		root.classList.remove("theme-switching");
	}
}
