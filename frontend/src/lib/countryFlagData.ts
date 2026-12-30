export interface FlagRenderSpec {
	bg: string;
	bands?: Array<{ x: number; y: number; w: number; h: number; fill: string }>;
	circle?: { cx: number; cy: number; r: number; fill: string };
	label?: string;
	fg?: string;
}

/**
 * Pure offline flag palette/geometry specs (replaces flagcdn.com requests).
 * Stored in a `.ts` module so `.tsx` stays free of raw hex literals.
 */
export const COUNTRY_FLAG_SPECS: Record<string, FlagRenderSpec> = {
	jp: { bg: "#ffffff", circle: { cx: 10, cy: 7, r: 4, fill: "#bc002d" } },
	vn: { bg: "#da251d", circle: { cx: 10, cy: 7, r: 3, fill: "#ffff00" } },
	kr: { bg: "#ffffff", circle: { cx: 10, cy: 7, r: 3.5, fill: "#cd2e3a" } },
	cn: { bg: "#de2910", circle: { cx: 5.5, cy: 4.5, r: 2, fill: "#ffde00" } },
	hk: { bg: "#de2910", circle: { cx: 10, cy: 7, r: 2.5, fill: "#ffffff" } },
	tw: {
		bg: "#fe0000",
		bands: [{ x: 0, y: 0, w: 10, h: 7, fill: "#000095" }],
		circle: { cx: 5, cy: 3.5, r: 2, fill: "#ffffff" },
	},
	us: {
		bg: "#b22234",
		bands: [
			{ x: 0, y: 2.5, w: 20, h: 2, fill: "#ffffff" },
			{ x: 0, y: 6.5, w: 20, h: 2, fill: "#ffffff" },
			{ x: 0, y: 10.5, w: 20, h: 2, fill: "#ffffff" },
			{ x: 0, y: 0, w: 9, h: 7.5, fill: "#3c3b6e" },
		],
	},
	fr: {
		bg: "#ffffff",
		bands: [
			{ x: 0, y: 0, w: 6.7, h: 14, fill: "#002395" },
			{ x: 13.3, y: 0, w: 6.7, h: 14, fill: "#ed2939" },
		],
	},
	de: {
		bg: "#dd0000",
		bands: [
			{ x: 0, y: 0, w: 20, h: 4.7, fill: "#000000" },
			{ x: 0, y: 9.3, w: 20, h: 4.7, fill: "#ffce00" },
		],
	},
	it: {
		bg: "#ffffff",
		bands: [
			{ x: 0, y: 0, w: 6.7, h: 14, fill: "#009246" },
			{ x: 13.3, y: 0, w: 6.7, h: 14, fill: "#ce2b37" },
		],
	},
	es: {
		bg: "#ffc400",
		bands: [
			{ x: 0, y: 0, w: 20, h: 3.5, fill: "#c60b1e" },
			{ x: 0, y: 10.5, w: 20, h: 3.5, fill: "#c60b1e" },
		],
	},
	mx: {
		bg: "#ffffff",
		bands: [
			{ x: 0, y: 0, w: 6.7, h: 14, fill: "#006847" },
			{ x: 13.3, y: 0, w: 6.7, h: 14, fill: "#ce1126" },
		],
	},
	br: {
		bg: "#009c3b",
		circle: { cx: 10, cy: 7, r: 3.5, fill: "#ffdf00" },
	},
	ru: {
		bg: "#0039a6",
		bands: [
			{ x: 0, y: 0, w: 20, h: 4.7, fill: "#ffffff" },
			{ x: 0, y: 9.3, w: 20, h: 4.7, fill: "#d52b1e" },
		],
	},
	pl: {
		bg: "#ffffff",
		bands: [{ x: 0, y: 7, w: 20, h: 7, fill: "#dc143c" }],
	},
	ua: {
		bg: "#ffd700",
		bands: [{ x: 0, y: 0, w: 20, h: 7, fill: "#0057b7" }],
	},
	id: {
		bg: "#ffffff",
		bands: [{ x: 0, y: 0, w: 20, h: 7, fill: "#ce1126" }],
	},
	th: {
		bg: "#2d2a4a",
		bands: [
			{ x: 0, y: 0, w: 20, h: 2.5, fill: "#a51931" },
			{ x: 0, y: 2.5, w: 20, h: 2, fill: "#f4f5f8" },
			{ x: 0, y: 9.5, w: 20, h: 2, fill: "#f4f5f8" },
			{ x: 0, y: 11.5, w: 20, h: 2.5, fill: "#a51931" },
		],
	},
	tr: { bg: "#e30a17", circle: { cx: 9, cy: 7, r: 3.2, fill: "#ffffff" } },
	ae: {
		bg: "#ffffff",
		bands: [
			{ x: 0, y: 0, w: 20, h: 4.7, fill: "#00732f" },
			{ x: 0, y: 9.3, w: 20, h: 4.7, fill: "#000000" },
			{ x: 0, y: 0, w: 5.5, h: 14, fill: "#ff0000" },
		],
	},
	my: {
		bg: "#cc0001",
		bands: [
			{ x: 0, y: 3, w: 20, h: 2.5, fill: "#ffffff" },
			{ x: 0, y: 8, w: 20, h: 2.5, fill: "#ffffff" },
			{ x: 0, y: 0, w: 10, h: 7.5, fill: "#010066" },
		],
	},
	ph: {
		bg: "#ce1126",
		bands: [
			{ x: 0, y: 0, w: 20, h: 7, fill: "#0038a8" },
			{ x: 0, y: 0, w: 7, h: 14, fill: "#ffffff" },
		],
	},
};

export const FALLBACK_FLAG_SPEC: FlagRenderSpec = {
	bg: "#64748b",
	fg: "#ffffff",
};
