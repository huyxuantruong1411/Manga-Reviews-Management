import { useCallback, useEffect, useState } from "react";
import client from "../api/client";
import {
	DEFAULT_STREAM_RULES,
	getStreamMode,
	LEVEL_TO_STRENGTH,
	putStreamMode,
	type StreamModeResponse,
	type StreamModeRules,
	strengthToLevel,
} from "../api/streamMode";

export interface BlurSettings {
	enabled: boolean;
	blurSuggestive: boolean;
	blurErotica: boolean;
	blurPornographic: boolean;
	blurTags: string[]; // tag database IDs
	blurGroups: string[]; // tag group names (lowercase)
	hideRating: boolean;
}

export interface MinimalManga {
	content_rating?: string | null;
	contentRating?: string | null;
	cover_censored?: boolean;
	tag_ids?: string[];
	tags?: Array<{
		_id?: string;
		mangadex_id?: string | null;
		group?: string;
	}>;
}

export interface BlurTag {
	_id: string;
	mangadex_id?: string | null;
	name: { en: string; vi?: string | null };
	group?: string;
}

const LEGACY_SETTINGS_KEY = "manga_blur_settings";
const LAST_ENABLED_KEY = "manga_stream_mode_last_enabled";
const MIGRATED_KEY = "manga_stream_mode_migrated";
const HIDE_RATING_KEY = "manga_hide_rating";
const BROADCAST_CHANNEL_NAME = "manga-stream-mode";

interface StreamModeStoreState {
	rules: StreamModeRules;
	configured: boolean;
	loaded: boolean;
	hideRating: boolean;
}

function readLocalHideRating(): boolean {
	try {
		const saved = localStorage.getItem(HIDE_RATING_KEY);
		if (saved === "true") return true;
		if (saved === "false") return false;
		const legacy = localStorage.getItem(LEGACY_SETTINGS_KEY);
		if (legacy) {
			const parsed = JSON.parse(legacy) as Partial<BlurSettings>;
			return Boolean(parsed.hideRating);
		}
	} catch {
		// ignore storage errors
	}
	return false;
}

function writeLocalHideRating(val: boolean): void {
	try {
		localStorage.setItem(HIDE_RATING_KEY, String(val));
	} catch {
		// ignore storage errors
	}
}

function readLastEnabled(): boolean {
	try {
		const last = localStorage.getItem(LAST_ENABLED_KEY);
		if (last === "true") return true;
		if (last === "false") return false;
		const legacy = localStorage.getItem(LEGACY_SETTINGS_KEY);
		if (legacy) {
			const parsed = JSON.parse(legacy) as Partial<BlurSettings>;
			return Boolean(parsed.enabled);
		}
	} catch {
		// ignore storage errors
	}
	return false;
}

function writeLastEnabled(val: boolean): void {
	try {
		localStorage.setItem(LAST_ENABLED_KEY, String(val));
	} catch {
		// ignore storage errors
	}
}

function buildLegacyMigrationRules(): StreamModeRules | null {
	try {
		if (localStorage.getItem(MIGRATED_KEY) === "1") return null;
		const raw = localStorage.getItem(LEGACY_SETTINGS_KEY);
		if (!raw) return null;
		const legacy = JSON.parse(raw) as Partial<BlurSettings>;
		return {
			enabled: Boolean(legacy.enabled),
			levels: {
				suggestive: legacy.blurSuggestive ? 1 : 0,
				erotica: legacy.blurErotica === false ? 0 : 2,
				pornographic: legacy.blurPornographic === false ? 0 : 3,
				unknown: 3,
			},
			strengths: {
				suggestive: legacy.blurSuggestive ? 55 : 0,
				erotica: legacy.blurErotica === false ? 0 : 80,
				pornographic: legacy.blurPornographic === false ? 0 : 95,
				unknown: 95,
			},
			tag_ids: Array.isArray(legacy.blurTags)
				? legacy.blurTags.map((t) => String(t))
				: [],
			tag_groups: Array.isArray(legacy.blurGroups)
				? legacy.blurGroups.map((g) => String(g).toLowerCase())
				: [],
			tag_level: 3,
			tag_strength: 95,
			style: "cutout",
			mute_skin: false,
		};
	} catch {
		return null;
	}
}

function rulesSignature(rules: StreamModeRules): string {
	return JSON.stringify({
		enabled: rules.enabled,
		levels: rules.levels,
		strengths: rules.strengths,
		tag_ids: [...rules.tag_ids].sort(),
		tag_groups: [...rules.tag_groups].sort(),
		tag_level: rules.tag_level,
		tag_strength: rules.tag_strength,
		style: rules.style,
		mute_skin: rules.mute_skin,
	});
}

function rulesToLegacySettings(
	rules: StreamModeRules,
	hideRating: boolean,
): BlurSettings {
	return {
		enabled: rules.enabled,
		blurSuggestive: rules.strengths.suggestive > 0,
		blurErotica: rules.strengths.erotica > 0,
		blurPornographic: rules.strengths.pornographic > 0,
		blurTags: [...rules.tag_ids],
		blurGroups: [...rules.tag_groups],
		hideRating,
	};
}

// ---------------------------------------------------------------------------
// Module-level shared store (one fetch, one BroadcastChannel, one visibility listener)
// ---------------------------------------------------------------------------
let storeState: StreamModeStoreState = {
	rules: {
		...DEFAULT_STREAM_RULES,
		enabled: readLastEnabled(),
	},
	configured: false,
	loaded: false,
	hideRating: readLocalHideRating(),
};

const listeners = new Set<() => void>();
let fetchPromise: Promise<void> | null = null;
let broadcastChannel: BroadcastChannel | null = null;
let globalsAttached = false;

let tagsCache: BlurTag[] | null = null;
let tagsPromise: Promise<BlurTag[]> | null = null;

function notifyListeners(): void {
	for (const listener of listeners) {
		listener();
	}
}

function applyServerState(remote: StreamModeResponse): void {
	writeLastEnabled(remote.enabled);
	if (
		storeState.loaded &&
		storeState.configured === remote.configured &&
		rulesSignature(storeState.rules) === rulesSignature(remote)
	) {
		return;
	}
	storeState = {
		...storeState,
		rules: {
			enabled: remote.enabled,
			levels: { ...remote.levels },
			strengths: { ...remote.strengths },
			tag_ids: [...remote.tag_ids],
			tag_groups: [...remote.tag_groups],
			tag_level: remote.tag_level,
			tag_strength: remote.tag_strength,
			style: remote.style,
			mute_skin: remote.mute_skin,
		},
		configured: remote.configured,
		loaded: true,
	};
	notifyListeners();
}

function broadcastAndReload(nextEnabled: boolean): void {
	writeLastEnabled(nextEnabled);
	try {
		if (broadcastChannel) {
			broadcastChannel.postMessage({
				type: "stream-mode-changed",
				enabled: nextEnabled,
				at: Date.now(),
			});
		}
	} catch {
		// ignore BroadcastChannel failures
	}
	window.location.reload();
}

function ensureGlobalListeners(): void {
	if (globalsAttached || typeof window === "undefined") return;
	globalsAttached = true;

	if (typeof BroadcastChannel !== "undefined") {
		try {
			broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
			broadcastChannel.addEventListener("message", (event) => {
				const data = event.data as { enabled?: unknown } | null;
				if (data && typeof data.enabled === "boolean") {
					writeLastEnabled(data.enabled);
				}
				window.location.reload();
			});
		} catch {
			broadcastChannel = null;
		}
	}

	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState !== "visible") return;
		getStreamMode()
			.then((remote) => {
				if (!remote) return;
				const prevSig = rulesSignature(storeState.rules);
				const nextSig = rulesSignature(remote);
				if (storeState.loaded && prevSig !== nextSig) {
					writeLastEnabled(remote.enabled);
					window.location.reload();
				} else {
					applyServerState(remote);
				}
			})
			.catch(() => {
				// fail-closed: retain existing state
			});
	});
}

function loadStreamModeOnce(): Promise<void> {
	if (fetchPromise) return fetchPromise;
	fetchPromise = getStreamMode()
		.then(async (remote) => {
			if (!remote) {
				// Unrecognized response (e.g. mock catch-all): keep fail-closed last_enabled
				storeState = { ...storeState, loaded: true };
				notifyListeners();
				return;
			}
			if (!remote.configured) {
				const migrated = buildLegacyMigrationRules();
				if (migrated) {
					try {
						localStorage.setItem(MIGRATED_KEY, "1");
						const saved = await putStreamMode(migrated);
						applyServerState(saved);
						if (saved.enabled) {
							broadcastAndReload(true);
						}
						return;
					} catch {
						// fail-closed: fall through and keep last_enabled
					}
				}
			}
			applyServerState(remote);
		})
		.catch(() => {
			// Fail-closed: preserve last known enabled flag if server is unreachable
			storeState = { ...storeState, loaded: true };
			notifyListeners();
		});
	return fetchPromise;
}

const getTagsCached = async (): Promise<BlurTag[]> => {
	if (tagsCache) return tagsCache;
	if (!tagsPromise) {
		tagsPromise = client
			.get("/api/tags/")
			.then((res) => {
				const normalized = Array.isArray(res.data)
					? (res.data as BlurTag[])
					: Array.isArray(res.data?.items)
						? (res.data.items as BlurTag[])
						: [];
				tagsCache = normalized;
				return normalized;
			})
			.catch((err) => {
				tagsPromise = null;
				throw err;
			});
	}
	return tagsPromise;
};

export function evaluateShouldBlur(
	manga: MinimalManga | null | undefined,
	rules: StreamModeRules,
	tags: BlurTag[],
): boolean {
	if (!rules.enabled) return false;
	if (!manga) return rules.strengths.unknown > 0;
	if (manga.cover_censored) return true;

	const rawRating = (manga.content_rating || manga.contentRating || "")
		.trim()
		.toLowerCase();
	const rating = rawRating === "hentai" ? "pornographic" : rawRating;

	let strength: number;
	if (rating === "safe") {
		strength = 0;
	} else if (
		rating === "suggestive" ||
		rating === "erotica" ||
		rating === "pornographic"
	) {
		strength = rules.strengths[rating];
	} else {
		strength = rules.strengths.unknown;
	}

	const mTagIds = manga.tag_ids || [];
	if (mTagIds.some((tid) => rules.tag_ids.includes(tid))) {
		strength = Math.max(strength, rules.tag_strength);
	}

	const mTags = manga.tags || [];
	if (
		mTags.some((t) => {
			if (t._id && rules.tag_ids.includes(t._id)) return true;
			if (
				t.mangadex_id &&
				tags.some(
					(dt) =>
						dt.mangadex_id === t.mangadex_id && rules.tag_ids.includes(dt._id),
				)
			) {
				return true;
			}
			if (t.group && rules.tag_groups.includes(t.group.toLowerCase())) {
				return true;
			}
			return false;
		})
	) {
		strength = Math.max(strength, rules.tag_strength);
	}

	if (rules.tag_groups.length > 0 && tags.length > 0 && mTagIds.length > 0) {
		const matchedTags = mTagIds
			.map((tid) => tags.find((t) => t._id === tid))
			.filter(Boolean) as BlurTag[];
		if (
			matchedTags.some(
				(t) => t.group && rules.tag_groups.includes(t.group.toLowerCase()),
			)
		) {
			strength = Math.max(strength, rules.tag_strength);
		}
	}

	return strength > 0;
}

export const useStreamMode = () => {
	const [state, setState] = useState<StreamModeStoreState>(() => storeState);
	const [tags, setTags] = useState<BlurTag[]>(() => tagsCache || []);

	useEffect(() => {
		ensureGlobalListeners();
		const listener = () => setState(storeState);
		listeners.add(listener);
		setState(storeState);

		void loadStreamModeOnce();

		getTagsCached()
			.then(setTags)
			.catch(() => {
				// non-fatal
			});

		return () => {
			listeners.delete(listener);
		};
	}, []);

	const shouldBlur = useCallback(
		(manga: MinimalManga | null | undefined): boolean =>
			evaluateShouldBlur(manga, state.rules, tags),
		[state.rules, tags],
	);

	const saveStreamMode = useCallback(
		async (
			nextRules: StreamModeRules,
			options?: { hideRating?: boolean; reload?: boolean },
		): Promise<StreamModeResponse> => {
			if (typeof options?.hideRating === "boolean") {
				writeLocalHideRating(options.hideRating);
				storeState = { ...storeState, hideRating: options.hideRating };
				notifyListeners();
			}
			const saved = await putStreamMode(nextRules);
			applyServerState(saved);
			try {
				localStorage.setItem(MIGRATED_KEY, "1");
			} catch {
				// ignore
			}
			if (options?.reload !== false) {
				broadcastAndReload(saved.enabled);
			}
			return saved;
		},
		[],
	);

	const toggleStreamMode = useCallback(
		async (nextEnabled?: boolean): Promise<StreamModeResponse> => {
			const enabled =
				typeof nextEnabled === "boolean"
					? nextEnabled
					: !storeState.rules.enabled;
			return saveStreamMode({ ...storeState.rules, enabled });
		},
		[saveStreamMode],
	);

	const setHideRating = useCallback((val: boolean) => {
		writeLocalHideRating(val);
		storeState = { ...storeState, hideRating: val };
		notifyListeners();
	}, []);

	const updateSettings = useCallback(
		(newSettings: BlurSettings) => {
			const nextStrengths = {
				...storeState.rules.strengths,
				suggestive: newSettings.blurSuggestive
					? Math.max(
							storeState.rules.strengths.suggestive,
							LEVEL_TO_STRENGTH[1],
						)
					: 0,
				erotica: newSettings.blurErotica
					? Math.max(storeState.rules.strengths.erotica, LEVEL_TO_STRENGTH[2])
					: 0,
				pornographic: newSettings.blurPornographic
					? Math.max(
							storeState.rules.strengths.pornographic,
							LEVEL_TO_STRENGTH[3],
						)
					: 0,
			};
			const nextRules: StreamModeRules = {
				...storeState.rules,
				enabled: newSettings.enabled,
				strengths: nextStrengths,
				levels: {
					suggestive: strengthToLevel(nextStrengths.suggestive),
					erotica: strengthToLevel(nextStrengths.erotica),
					pornographic: strengthToLevel(nextStrengths.pornographic),
					unknown: strengthToLevel(nextStrengths.unknown),
				},
				tag_ids: newSettings.blurTags,
				tag_groups: newSettings.blurGroups.map((g) => g.toLowerCase()),
			};
			void saveStreamMode(nextRules, { hideRating: newSettings.hideRating });
		},
		[saveStreamMode],
	);

	const settings = rulesToLegacySettings(state.rules, state.hideRating);

	return {
		rules: state.rules,
		configured: state.configured,
		loaded: state.loaded,
		hideRating: state.hideRating,
		settings,
		shouldBlur,
		saveStreamMode,
		toggleStreamMode,
		setHideRating,
		updateSettings,
		tags,
	};
};

export const useMangaBlur = useStreamMode;
