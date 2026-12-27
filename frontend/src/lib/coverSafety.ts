import { apiUrl } from "@/api/client";

export const SAFE_COVER_PATH = "/api/covers/safe";
const COVER_PROXY_PATH = "/api/mangadex/cover-proxy";

const DEFAULT_STORAGE_ORIGIN = "http://localhost:9000";
const DEFAULT_STORAGE_BUCKET = "manga-library";

export type CoverDisplay = "show" | "placeholder";
export type CoverPreviewStyle = "cutout" | "mesh" | "mosaic" | "bands";

const configuredStorageOrigin = (
	import.meta.env.VITE_STORAGE_ORIGIN as string | undefined
)?.trim();
const configuredStorageBucket = (
	import.meta.env.VITE_STORAGE_BUCKET as string | undefined
)?.trim();

function parseOrigin(raw: string): URL | null {
	try {
		return new URL(raw);
	} catch {
		return null;
	}
}

function isEquivalentLocalhost(a: string, b: string): boolean {
	const x = a.toLowerCase();
	const y = b.toLowerCase();
	if (x === y) return true;
	return (
		(x === "localhost" && y === "127.0.0.1") ||
		(x === "127.0.0.1" && y === "localhost")
	);
}

/**
 * Convert a server-relative safe-cover path (`/api/covers/safe?...`) to an absolute API URL.
 */
export function resolveSafeCoverUrl(url: string): string {
	if (url.startsWith(`${SAFE_COVER_PATH}?`) || url === SAFE_COVER_PATH) {
		return apiUrl(url);
	}
	return url;
}

/**
 * Recursively rewrite relative `/api/covers/safe?...` URLs inside JSON API payloads.
 */
export function rewriteSafeUrlsInPayload<T>(data: T): T {
	if (typeof data === "string") {
		return resolveSafeCoverUrl(data) as T;
	}
	if (Array.isArray(data)) {
		let changed = false;
		const next = data.map((item) => {
			const updated = rewriteSafeUrlsInPayload(item);
			if (updated !== item) changed = true;
			return updated;
		});
		return (changed ? next : data) as T;
	}
	if (data && typeof data === "object") {
		const record = data as Record<string, unknown>;
		let changed = false;
		const next: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(record)) {
			const updated = rewriteSafeUrlsInPayload(value);
			if (updated !== value) changed = true;
			next[key] = updated;
		}
		return (changed ? next : data) as T;
	}
	return data;
}

export function isSafeCoverUrl(src: string | null | undefined): boolean {
	if (!src) return false;
	if (src.startsWith(`${SAFE_COVER_PATH}?`) || src === SAFE_COVER_PATH) {
		return true;
	}
	try {
		const parsed = new URL(src, "http://placeholder.local");
		return parsed.pathname === SAFE_COVER_PATH;
	} catch {
		return false;
	}
}

export function isCoverProxyUrl(src: string | null | undefined): boolean {
	if (!src) return false;
	if (src.startsWith(`${COVER_PROXY_PATH}?`) || src === COVER_PROXY_PATH) {
		return true;
	}
	try {
		const parsed = new URL(src, "http://placeholder.local");
		return parsed.pathname === COVER_PROXY_PATH;
	} catch {
		return false;
	}
}

/**
 * Strictly verify that `src` matches the configured MinIO storage origin and bucket.
 */
export function isStorageUrl(src: string | null | undefined): boolean {
	if (!src || !/^https?:\/\//i.test(src)) return false;
	const target = parseOrigin(src);
	const expected = parseOrigin(
		configuredStorageOrigin || DEFAULT_STORAGE_ORIGIN,
	);
	if (!target || !expected) return false;
	if (target.protocol !== expected.protocol) return false;
	if (target.port !== expected.port) return false;
	if (!isEquivalentLocalhost(target.hostname, expected.hostname)) return false;
	const bucket = (configuredStorageBucket || DEFAULT_STORAGE_BUCKET).replace(
		/^\/+|\/+$/g,
		"",
	);
	return target.pathname.startsWith(`/${bucket}/`);
}

/**
 * Shared display guard for covers (especially URLs produced outside the backend guard).
 */
export function coverDisplayMode(
	src: string | null | undefined,
	rating: string | null | undefined,
	streaming: boolean,
): CoverDisplay {
	if (!src) return "placeholder";
	if (!streaming) return "show";
	if (isSafeCoverUrl(src) || isCoverProxyUrl(src)) return "show";
	if (isStorageUrl(src)) return "show";
	return (rating ?? "").trim().toLowerCase() === "safe"
		? "show"
		: "placeholder";
}

/**
 * Return the URL that is safe to show inside a cover zoom lightbox.
 * - When stream mode is ON: allows zooming server-safe `/api/covers/safe?...`
 *   (or cover-proxy) variants so users can inspect blurred covers without ever
 *   putting original uncensored URLs into the lightbox DOM.
 * - When stream mode is OFF: blocks zooming covers that are locally CSS-blurred.
 */
export function getZoomableCoverUrl(
	src: string | null | undefined,
	contentRating: string | null | undefined,
	shouldBlur: boolean,
	streaming: boolean,
): string | null {
	if (!src) return null;
	const resolved = resolveSafeCoverUrl(src);
	if (streaming) {
		if (coverDisplayMode(resolved, contentRating, true) !== "show") {
			return null;
		}
		if (shouldBlur && !isSafeCoverUrl(resolved) && !isCoverProxyUrl(resolved)) {
			return null;
		}
		return resolved;
	}
	return shouldBlur ? null : resolved;
}

/**
 * Extract a MinIO object key under `covers/` or `cover-arts/` from a storage URL.
 */
export function extractStorageCoverKey(
	url: string | null | undefined,
): string | null {
	if (!isStorageUrl(url) || !url) return null;
	try {
		const parsed = new URL(url);
		const bucket = (configuredStorageBucket || DEFAULT_STORAGE_BUCKET).replace(
			/^\/+|\/+$/g,
			"",
		);
		const prefix = `/${bucket}/`;
		if (!parsed.pathname.startsWith(prefix)) return null;
		const key = decodeURIComponent(parsed.pathname.slice(prefix.length));
		if (
			(key.startsWith("covers/") || key.startsWith("cover-arts/")) &&
			!key.includes("..") &&
			!key.includes("\\")
		) {
			return key;
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Base64url-encode a MinIO cover object key as a backend `k:<key>` safe-cover ref token.
 */
export function encodeCoverKeyRef(minioKey: string): string {
	const raw = `k:${minioKey}`;
	const bytes = new TextEncoder().encode(raw);
	let binary = "";
	for (const b of bytes) {
		binary += String.fromCharCode(b);
	}
	return btoa(binary)
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}

/**
 * Build a deterministic synthetic SVG preview illustrating the chosen abstraction style.
 * Used as an offline fallback in Settings when no safe library cover is available.
 */
export function getSyntheticStylePreviewUrl(
	style: CoverPreviewStyle,
	muteSkin: boolean,
): string {
	const warm = muteSkin ? "#9ca3af" : "#f2c6a0";
	const accent = muteSkin ? "#64748b" : "#e15b64";
	const top = "#5b3b8c";
	const bottom = "#2f9e66";
	const light = "#f3efe6";

	let body = "";
	if (style === "bands") {
		body = `
			<rect x="0" y="0" width="160" height="72" fill="${top}"/>
			<rect x="0" y="72" width="160" height="58" fill="${bottom}"/>
			<rect x="0" y="130" width="160" height="44" fill="${accent}"/>
			<rect x="0" y="174" width="160" height="38" fill="${light}"/>
			<rect x="0" y="212" width="160" height="28" fill="${warm}"/>
		`;
	} else if (style === "mesh") {
		body = `
			<defs>
				<radialGradient id="g1" cx="45%" cy="32%" r="55%">
					<stop offset="0%" stop-color="${warm}"/>
					<stop offset="100%" stop-color="${top}" stop-opacity="0"/>
				</radialGradient>
				<radialGradient id="g2" cx="65%" cy="78%" r="55%">
					<stop offset="0%" stop-color="${bottom}"/>
					<stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
				</radialGradient>
			</defs>
			<rect width="160" height="240" fill="${top}"/>
			<rect width="160" height="240" fill="url(#g1)"/>
			<rect width="160" height="240" fill="url(#g2)"/>
		`;
	} else if (style === "mosaic") {
		body = `
			<rect width="160" height="240" fill="#18181b"/>
			<polygon points="0,0 80,0 62,74 0,68" fill="${top}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="80,0 160,0 160,82 62,74" fill="${accent}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="0,68 62,74 52,148 0,140" fill="${light}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="62,74 160,82 110,152 52,148" fill="${warm}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="160,82 160,240 110,152" fill="${top}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="0,140 52,148 76,240 0,240" fill="${bottom}" stroke="#1f1f23" stroke-width="2"/>
			<polygon points="52,148 110,152 160,240 76,240" fill="${accent}" stroke="#1f1f23" stroke-width="2"/>
		`;
	} else {
		body = `
			<rect width="160" height="240" fill="${top}"/>
			<path d="M0,55 Q42,20 96,48 T160,32 L160,145 Q110,115 62,135 T0,118 Z" fill="${accent}"/>
			<path d="M36,68 Q84,38 116,74 Q132,102 86,112 Q42,118 36,68 Z" fill="${warm}"/>
			<path d="M18,130 Q74,104 118,136 L142,240 L0,240 Z" fill="${bottom}"/>
			<path d="M98,10 Q144,2 152,46 Q128,62 96,40 Z" fill="${light}"/>
		`;
	}

	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 240" width="160" height="240">${body}</svg>`;
	return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
