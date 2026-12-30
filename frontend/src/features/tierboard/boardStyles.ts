import type { CSSProperties } from "react";
import type { CardSize } from "@/types/tierlist";

export function getOverlayStyle(reducedMotion: boolean): CSSProperties {
	return {
		transform: reducedMotion ? undefined : "scale(1.04)",
		transition: reducedMotion ? "none" : "box-shadow 160ms ease",
	};
}

export function getCardWidthStyle(size: CardSize): CSSProperties {
	if (size === "compact") return { width: 64 };
	if (size === "large") return { width: 112 };
	return { width: 88 };
}

export function getRowLockHeightStyle(
	lockedHeight: number | undefined,
): CSSProperties | undefined {
	if (!lockedHeight || lockedHeight <= 0) return undefined;
	return { minHeight: Math.round(lockedHeight) };
}

export function getPoolBodyHeightStyle(heightPx: number): CSSProperties {
	return { height: Math.round(heightPx) };
}
