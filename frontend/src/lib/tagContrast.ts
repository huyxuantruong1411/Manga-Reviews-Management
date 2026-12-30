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

const WHITE_TEXT_HEX = "#ffffff";
const DARK_TEXT_HEX = "#111827";
const DARK_TEXT_LUMINANCE = relativeLuminance({ r: 17, g: 24, b: 39 });
const MIN_WHITE_TEXT_CONTRAST = 4.5;
const TARGET_DARKENED_WHITE_CONTRAST = 5.0;
const MIN_DARK_TEXT_CONTRAST = 6.0;

function contrastRatio(l1: number, l2: number): number {
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function toHex(rgb: RGB): string {
	const channel = (value: number) =>
		Math.max(0, Math.min(255, value)).toString(16).padStart(2, "0");
	return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

function darkenToWhiteContrast(rgb: RGB, minContrast: number): string {
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 24; i++) {
		const mid = (lo + hi) / 2;
		const scaled: RGB = {
			r: Math.floor(rgb.r * mid),
			g: Math.floor(rgb.g * mid),
			b: Math.floor(rgb.b * mid),
		};
		if (contrastRatio(1, relativeLuminance(scaled)) >= minContrast) {
			lo = mid;
		} else {
			hi = mid;
		}
	}
	return toHex({
		r: Math.floor(rgb.r * lo),
		g: Math.floor(rgb.g * lo),
		b: Math.floor(rgb.b * lo),
	});
}

/**
 * Returns accessible className/style for a tag badge given an optional color string.
 * - Missing/unparseable colors fall back to semantic muted surface tokens (no inline style).
 * - Dark colors keep white text when contrast >= 4.5:1.
 * - Bright colors keep dark (#111827) text when contrast >= 6.0:1.
 * - Mid-luminance saturated colors (e.g. #ef4444) are subtly darkened to reach >= 5.0:1 with white text.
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
	if (contrastRatio(1, lum) >= MIN_WHITE_TEXT_CONTRAST) {
		return {
			className: "",
			style: {
				backgroundColor: color,
				color: WHITE_TEXT_HEX,
			},
		};
	}
	if (contrastRatio(DARK_TEXT_LUMINANCE, lum) >= MIN_DARK_TEXT_CONTRAST) {
		return {
			className: "",
			style: {
				backgroundColor: color,
				color: DARK_TEXT_HEX,
			},
		};
	}
	return {
		className: "",
		style: {
			backgroundColor: darkenToWhiteContrast(
				parsed,
				TARGET_DARKENED_WHITE_CONTRAST,
			),
			color: WHITE_TEXT_HEX,
		},
	};
}
