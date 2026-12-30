import React from "react";
import type { Manga } from "./types";

export const getReadStatusInfo = (status: string) => {
	const s = status ? status.toLowerCase() : "";
	switch (s) {
		case "unread":
			return {
				label: "Unread",
				badgeClass:
					"bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border-zinc-200 dark:border-zinc-700",
				colorCode: "#71717a",
			};
		case "reading":
			return {
				label: "Reading",
				badgeClass:
					"bg-blue-100 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-900/50",
				colorCode: "#3b82f6",
			};
		case "completed":
			return {
				label: "Completed",
				badgeClass:
					"bg-green-100 dark:bg-green-950/40 text-green-700 dark:text-green-300 border-green-200 dark:border-green-900/50",
				colorCode: "#22c55e",
			};
		case "dropped":
			return {
				label: "Dropped",
				badgeClass:
					"bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300 border-red-200 dark:border-red-900/50",
				colorCode: "#ef4444",
			};
		case "on_hold":
			return {
				label: "On Hold",
				badgeClass:
					"bg-yellow-100 dark:bg-yellow-950/40 text-yellow-700 dark:text-yellow-300 border-yellow-200 dark:border-yellow-900/50",
				colorCode: "#eab308",
			};
		case "plan_to_read":
			return {
				label: "Plan to Read",
				badgeClass:
					"bg-purple-100 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-900/50",
				colorCode: "#a855f7",
			};
		case "re_reading":
			return {
				label: "Re-Reading",
				badgeClass:
					"bg-pink-100 dark:bg-pink-950/40 text-pink-700 dark:text-pink-300 border-pink-200 dark:border-pink-900/50",
				colorCode: "#ec4899",
			};
		default:
			return {
				label: status || "Unread",
				badgeClass:
					"bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border-zinc-200 dark:border-zinc-700",
				colorCode: "#71717a",
			};
	}
};

export const getFlagInfo = (
	langCode: string,
): { countryCode: string; label: string; isRomanized: boolean } => {
	const code = langCode ? langCode.toLowerCase() : "";
	let countryCode = "us";
	const label = langCode ? langCode.toUpperCase() : "EN";
	let isRomanized = false;

	const mapping: { [key: string]: string } = {
		en: "us",
		ja: "jp",
		vi: "vn",
		ko: "kr",
		zh: "cn",
		"zh-hk": "hk",
		fr: "fr",
		de: "de",
		es: "es",
		"es-la": "mx",
		"pt-br": "br",
		ru: "ru",
		it: "it",
		pl: "pl",
		tr: "tr",
		uk: "ua",
		ar: "ae",
		id: "id",
		th: "th",
		ms: "my",
		tl: "ph",
	};

	let cleanCode = code;
	if (code.endsWith("-ro")) {
		cleanCode = code.substring(0, code.length - 3);
		isRomanized = true;
	}

	if (mapping[cleanCode]) {
		countryCode = mapping[cleanCode];
	} else {
		if (cleanCode.length === 2) {
			countryCode = cleanCode;
		}
	}

	return {
		countryCode,
		label,
		isRomanized,
	};
};

export const ALT_TITLE_LANGUAGES = [
	{ code: "vi", label: "VI (Vietnamese)" },
	{ code: "ja", label: "JA (Japanese)" },
	{ code: "ja-ro", label: "JA-RO (Romanized)" },
	{ code: "en", label: "EN (English)" },
	{ code: "ko", label: "KO (Korean)" },
	{ code: "ko-ro", label: "KO-RO (Romanized)" },
	{ code: "zh", label: "ZH (Chinese)" },
	{ code: "zh-ro", label: "ZH-RO (Romanized)" },
	{ code: "ru", label: "RU (Russian)" },
	{ code: "ru-ro", label: "RU-RO (Romanized)" },
	{ code: "fr", label: "FR (French)" },
	{ code: "de", label: "DE (German)" },
	{ code: "es", label: "ES (Spanish)" },
	{ code: "it", label: "IT (Italian)" },
	{ code: "pl", label: "PL (Polish)" },
	{ code: "tr", label: "TR (Turkish)" },
	{ code: "uk", label: "UK (Ukrainian)" },
	{ code: "id", label: "ID (Indonesian)" },
	{ code: "th", label: "TH (Thai)" },
	{ code: "pt-br", label: "PT-BR (Portuguese)" },
];

export const ORIGINAL_LANGUAGES = [
	{ code: "ja", label: "Japanese (ja) - Manga" },
	{ code: "ko", label: "Korean (ko) - Manhwa" },
	{ code: "zh", label: "Chinese (zh) - Manhua" },
	{ code: "en", label: "English (en) - OEL / Comic" },
	{ code: "vi", label: "Vietnamese (vi)" },
	{ code: "ru", label: "Russian (ru)" },
	{ code: "fr", label: "French (fr) - Manfra" },
	{ code: "de", label: "German (de)" },
	{ code: "es", label: "Spanish (es)" },
	{ code: "it", label: "Italian (it)" },
	{ code: "id", label: "Indonesian (id)" },
	{ code: "th", label: "Thai (th)" },
	{ code: "pt-br", label: "Portuguese (pt-br)" },
];

export const getTrackerStyle = (title: string) => {
	switch (title.toLowerCase()) {
		case "myanimelist":
			return "bg-[#2e51a2]/10 hover:bg-[#2e51a2]/20 text-[#2e51a2] border-[#2e51a2]/20 dark:bg-blue-500/15 dark:hover:bg-blue-500/25 dark:text-blue-300 dark:border-blue-400/30";
		case "anilist":
			return "bg-[#02a9ff]/10 hover:bg-[#02a9ff]/20 text-[#02a9ff] border-[#02a9ff]/20";
		case "anime-planet":
			return "bg-[#c51d25]/10 hover:bg-[#c51d25]/20 text-[#c51d25] border-[#c51d25]/20 dark:bg-rose-500/15 dark:hover:bg-rose-500/25 dark:text-rose-300 dark:border-rose-400/30";
		case "kitsu":
			return "bg-[#f35f4c]/10 hover:bg-[#f35f4c]/20 text-[#f35f4c] border-[#f35f4c]/20";
		case "mangaupdates":
			return "bg-[#006097]/10 hover:bg-[#006097]/20 text-[#006097] border-[#006097]/20 dark:bg-sky-500/15 dark:hover:bg-sky-500/25 dark:text-sky-300 dark:border-sky-400/30";
		default:
			return "bg-zinc-100 dark:bg-zinc-800 text-[var(--text-primary)] border-[var(--border-primary)]";
	}
};

export const getTrackerIcon = (title: string) => {
	let color = "#71717a";
	switch (title.toLowerCase()) {
		case "myanimelist":
			color = "#2e51a2";
			break;
		case "anilist":
			color = "#02a9ff";
			break;
		case "anime-planet":
			color = "#c51d25";
			break;
		case "kitsu":
			color = "#f35f4c";
			break;
		case "mangaupdates":
			color = "#006097";
			break;
	}
	return (
		<span
			className="w-1.5 h-1.5 rounded-full"
			style={{ backgroundColor: color }}
		/>
	);
};

export const getProviderStyle = (title: string) => {
	switch (title.toLowerCase()) {
		case "mangadex":
			return "bg-[#ff6740]/10 hover:bg-[#ff6740]/20 text-[#ff6740] border-[#ff6740]/25";
		case "amazon":
			return "bg-[#ff9900]/10 hover:bg-[#ff9900]/20 text-[#ff9900] border-[#ff9900]/25";
		case "ebookjapan":
			return "bg-[#e60012]/10 hover:bg-[#e60012]/20 text-[#e60012] border-[#e60012]/25 dark:bg-rose-500/15 dark:hover:bg-rose-500/25 dark:text-rose-300 dark:border-rose-400/30";
		case "cdjapan":
			return "bg-[#0099ff]/10 hover:bg-[#0099ff]/20 text-[#0099ff] border-[#0099ff]/25";
		case "bookwalker":
			return "bg-[#00a0e9]/10 hover:bg-[#00a0e9]/20 text-[#00a0e9] border-[#00a0e9]/25";
		case "novelupdates":
			return "bg-[#7b1fa2]/10 hover:bg-[#7b1fa2]/20 text-[#7b1fa2] border-[#7b1fa2]/25 dark:bg-purple-500/15 dark:hover:bg-purple-500/25 dark:text-purple-300 dark:border-purple-400/30";
		case "official raw":
			return "bg-[#2e7d32]/10 hover:bg-[#2e7d32]/20 text-[#2e7d32] border-[#2e7d32]/25 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:text-emerald-300 dark:border-emerald-400/30";
		case "official english":
			return "bg-[#3f51b5]/10 hover:bg-[#3f51b5]/20 text-[#3f51b5] border-[#3f51b5]/25 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 dark:text-indigo-300 dark:border-indigo-400/30";
		default:
			return "bg-zinc-100 dark:bg-zinc-800 text-[var(--text-primary)] border-[var(--border-primary)] hover:bg-zinc-200 dark:hover:bg-zinc-700";
	}
};

export const getProviderIcon = (title: string) => {
	let color = "#71717a";
	switch (title.toLowerCase()) {
		case "mangadex":
			color = "#ff6740";
			break;
		case "amazon":
			color = "#ff9900";
			break;
		case "ebookjapan":
			color = "#e60012";
			break;
		case "cdjapan":
			color = "#0099ff";
			break;
		case "bookwalker":
			color = "#00a0e9";
			break;
		case "novelupdates":
			color = "#7b1fa2";
			break;
		case "official raw":
			color = "#2e7d32";
			break;
		case "official english":
			color = "#3f51b5";
			break;
	}
	return (
		<span
			className="w-1.5 h-1.5 rounded-full"
			style={{ backgroundColor: color }}
		/>
	);
};

export const getDemographicBadge = (demographic: string | null | undefined) => {
	if (!demographic)
		return <span className="text-xs text-muted-foreground italic">None</span>;
	const demo = demographic.toLowerCase();
	let bg =
		"bg-zinc-100 dark:bg-zinc-800 text-zinc-500 border-zinc-200 dark:border-zinc-700";
	if (demo === "shounen") {
		bg =
			"bg-blue-100 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-900/50";
	} else if (demo === "shoujo") {
		bg =
			"bg-pink-100 dark:bg-pink-950/40 text-pink-600 dark:text-pink-400 border-pink-200 dark:border-pink-900/50";
	} else if (demo === "seinen") {
		bg =
			"bg-purple-100 dark:bg-purple-950/40 text-purple-600 dark:text-purple-400 border-purple-200 dark:border-purple-900/50";
	} else if (demo === "josei") {
		bg =
			"bg-red-100 dark:bg-red-950/40 text-red-600 dark:text-red-400 border-red-200 dark:border-red-900/50";
	}
	return (
		<span
			className={`px-2.5 py-1 text-xs font-bold rounded-xl border capitalize ${bg}`}
		>
			{demo}
		</span>
	);
};

export const renderCreatorLinks = (
	navigate: (to: string) => void,
	manga: Manga | null,
	creatorString: string,
	role?: "author" | "artist",
) => {
	if (
		!creatorString ||
		creatorString === "Unknown" ||
		creatorString === "N/A"
	) {
		return <span>{creatorString || "Unknown"}</span>;
	}
	const creators = creatorString
		.split(/[,;]/)
		.map((c) => c.trim())
		.filter(Boolean);
	return (
		<>
			{creators.map((name, index) => {
				const matchedRef =
					manga?.creators?.find(
						(c) =>
							c.name.toLowerCase() === name.toLowerCase() &&
							(!role || c.role === role),
					) ||
					manga?.creators?.find(
						(c) => c.name.toLowerCase() === name.toLowerCase(),
					);
				const href = matchedRef?.creator_id
					? `/author/${encodeURIComponent(matchedRef.creator_id)}${
							matchedRef.slug ? `/${encodeURIComponent(matchedRef.slug)}` : ""
						}`
					: `/author/${encodeURIComponent(name)}`;

				return (
					<React.Fragment key={`${name}-${index}`}>
						{index > 0 && (
							<span className="text-[var(--text-secondary)]">, </span>
						)}
						<a
							href={href}
							title={
								matchedRef?.creator_id
									? `${name} (${matchedRef.creator_id})`
									: name
							}
							onClick={(e) => {
								if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
									return;
								}
								e.stopPropagation();
								e.preventDefault();
								navigate(href);
							}}
							onMouseDown={(e) => {
								if (e.button === 1) e.preventDefault();
							}}
							onAuxClick={(e) => {
								if (e.button === 1) {
									window.open(href, "_blank");
								}
							}}
							className="hover:text-[var(--brand-orange)] hover:underline cursor-pointer transition duration-150"
						>
							{name}
						</a>
					</React.Fragment>
				);
			})}
		</>
	);
};

export const renderPublicationStatusBadge = (status?: string | null) => {
	if (!status) return null;
	const s = status.toLowerCase();
	let colorClass =
		"bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700";
	if (s === "completed") {
		colorClass =
			"bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30";
	} else if (s === "ongoing") {
		colorClass =
			"bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
	} else if (s === "hiatus") {
		colorClass =
			"bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30";
	} else if (s === "cancelled") {
		colorClass =
			"bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30";
	}
	return (
		<span
			className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border shadow-xs ${colorClass}`}
		>
			{status}
		</span>
	);
};
