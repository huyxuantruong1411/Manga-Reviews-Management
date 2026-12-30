import type React from "react";
import { useEffect, useState } from "react";

interface PetalConfig {
	id: number;
	left: string;
	size: string;
	duration: string;
	delay: string;
	drift: string;
	rotate: string;
}

// Deterministic <= 24 petal descriptors (no inline style={{...}} needed)
const PETALS: PetalConfig[] = Array.from({ length: 20 }, (_, i) => ({
	id: i,
	left: `${(i * 5.1 + (i % 3) * 1.4) % 98}%`,
	size: `${8 + (i % 4) * 2.5}px`,
	duration: `${10 + (i % 6) * 2.2}s`,
	delay: `-${(i * 1.3) % 14}s`,
	drift: `${(i % 2 === 0 ? 1 : -1) * (28 + (i % 5) * 14)}px`,
	rotate: `${(i % 2 === 0 ? 1 : -1) * (200 + (i % 4) * 65)}deg`,
}));

/**
 * Lazy decorative falling sakura petals (#15).
 * Only mounted when palette === "sakura", effects === true, and motion === "full".
 * Automatically pauses when the browser tab becomes hidden.
 */
export const SakuraPetals: React.FC = () => {
	const [paused, setPaused] = useState(
		typeof document !== "undefined" && document.visibilityState === "hidden",
	);

	useEffect(() => {
		const onVis = () => {
			setPaused(document.visibilityState === "hidden");
		};
		document.addEventListener("visibilitychange", onVis);
		return () => document.removeEventListener("visibilitychange", onVis);
	}, []);

	return (
		<div
			aria-hidden="true"
			className={
				paused
					? "pointer-events-none fixed inset-0 z-0 overflow-hidden sakura-petals-paused"
					: "pointer-events-none fixed inset-0 z-0 overflow-hidden"
			}
		>
			{PETALS.map((petal) => (
				<span
					key={petal.id}
					className="sakura-petal"
					ref={(el) => {
						if (!el) return;
						el.style.setProperty("--petal-left", petal.left);
						el.style.setProperty("--petal-size", petal.size);
						el.style.setProperty("--petal-duration", petal.duration);
						el.style.setProperty("--petal-delay", petal.delay);
						el.style.setProperty("--petal-drift", petal.drift);
						el.style.setProperty("--petal-rotate", petal.rotate);
					}}
				/>
			))}
		</div>
	);
};

export default SakuraPetals;
