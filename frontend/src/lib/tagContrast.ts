import type { CSSProperties } from "react";

interface RGB {
	r: number;
	g: number;
	b: number;
}

function parseColor(raw: string): RGB | null {
	const input = raw.trim().toLowerCase();
	if (!input || input.startsWith("var(")) return null;

	if (input.startsWith("#")) {
		const hex = input.slice(1);
		if (hex.length === 3) {
			const r = Number.parseInt(hex[0] + hex[0], 16);
			const g = Number.parseInt(hex[1] + hex[1], 16);
			const b = Number.parseInt(hex[2] + hex[2], 16);
			return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)
				? null
				: { r, g, b };
		}
		if (hex.length === 6 || hex.length === 8) {
			const r = Number.parseInt(hex.slice(0, 2), 16);
			const g = Number.parseInt(hex.slice(2, 4), 16);
			const b = Number.parseInt(hex.slice(4, 6), 16);
			return Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)
				? null
				: { r, g, b };
		}
		return null;
	}

	const rgbMatch = input.match(
		/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/,
	);
	if (rgbMatch) {
		return {
			r: Math.min(255, Number.parseInt(rgbMatch[1], 10)),
			g: Math.min(255, Number.parseInt(rgbMatch[2], 10)),
			b: Math.min(255, Number.parseInt(rgbMatch[3], 10)),
		};
	}

	return null;
}

function channelToLinear(channel: number): number {
	const s = channel / 255;
	return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(rgb: RGB): number {
	return (
		0.2126 * channelToLinear(rgb.r) +
		0.7152 * channelToLinear(rgb.g) +
		0.0722 * channelToLinear(rgb.b)
	);
}

/**
 * Returns accessible className/style for a tag badge given an optional color string.
 * - Missing/unparseable colors fall back to semantic muted surface tokens (no inline style).
 * - Explicit colors pick dark (#111827) or light (#ffffff) foreground by WCAG luminance.
 */
export function getTagBadgePresentation(color?: string | null): {
	className: string;
	style?: CSSProperties;
} {
	if (!color) {
		return { className: "bg-muted text-foreground border border-border/60" };
	}
	const parsed = parseColor(color);
	if (!parsed) {
		return { className: "bg-muted text-foreground border border-border/60" };
	}
	const lum = relativeLuminance(parsed);
	const textColor = lum > 0.179 ? "#111827" : "#ffffff";
	return {
		className: "",
		style: {
			backgroundColor: color,
			color: textColor,
		},
	};
}
