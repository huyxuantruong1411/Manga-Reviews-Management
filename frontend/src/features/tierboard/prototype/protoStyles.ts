import type { CSSProperties } from "react";

export function getProtoOverlayStyle(reducedMotion: boolean): CSSProperties {
	return {
		transform: reducedMotion ? undefined : "scale(1.04)",
		transition: reducedMotion ? "none" : "box-shadow 160ms ease",
	};
}

export function getProtoCardSizeStyle(size: "S" | "M" | "L"): CSSProperties {
	if (size === "S") return { width: 64 };
	if (size === "L") return { width: 112 };
	return { width: 88 };
}
