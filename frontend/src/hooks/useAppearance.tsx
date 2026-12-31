import type React from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";

import { THEME_COLOR_MAP } from "@/lib/appearanceTokens";

export type AppearanceMode = "system" | "light" | "dark";
export type AppearancePalette =
	| "editorial"
	| "paper"
	| "sakura"
	| "screentone"
	| "contrast";
export type AppearanceLayout = "classic" | "mangadex" | "cinematic" | "compact";
export type MotionLevel = "system" | "full" | "subtle" | "off";
export type ReaderTransition = "slide" | "fade" | "none";

export interface AppearanceState {
	mode: AppearanceMode;
	palette: AppearancePalette;
	layout: AppearanceLayout;
	motion: MotionLevel;
	singleKeyShortcuts: boolean;
	readerTransition: ReaderTransition;
	effects: boolean;
}

export const APPEARANCE_STORAGE_KEY = "appearance.v1";

export const DEFAULT_APPEARANCE: AppearanceState = {
	mode: "system",
	palette: "editorial",
	layout: "classic",
	motion: "system",
	singleKeyShortcuts: false,
	readerTransition: "slide",
	effects: false,
};

export const LAYOUT_OPTIONS: ReadonlyArray<{
	id: AppearanceLayout;
	label: string;
	description: string;
}> = [
	{
		id: "classic",
		label: "Tiêu chuẩn",
		description: "Thẻ chi tiết cân đối, bố cục mặc định rõ ràng",
	},
	{
		id: "mangadex",
		label: "MangaDex Banner",
		description: "Ảnh bìa làm banner nền mờ phía trên, bìa nổi qua đường chân",
	},
	{
		id: "cinematic",
		label: "Tạp chí",
		description: "Ánh sáng bìa mờ toàn khung kết hợp thẻ kính editorial",
	},
	{
		id: "compact",
		label: "Gọn nhẹ",
		description:
			"Header ngang nhỏ gọn, hiển thị chương và review ngay trên đầu",
	},
];

export const PALETTE_OPTIONS: ReadonlyArray<{
	id: AppearancePalette;
	label: string;
	description: string;
}> = [
	{
		id: "editorial",
		label: "Editorial",
		description: "Trắng xanh và cam đỏ (giao diện mặc định)",
	},
	{
		id: "paper",
		label: "Paper",
		description: "Giấy ấm, nâu đất, dịu mắt khi viết review lâu",
	},
	{
		id: "sakura",
		label: "Sakura",
		description: "Hồng anh đào, mận chín nhẹ nhàng",
	},
	{
		id: "screentone",
		label: "Screentone",
		description: "Đen trắng viền đậm, điểm đỏ kiểu trang truyện",
	},
	{
		id: "contrast",
		label: "Contrast",
		description: "Tương phản tối đa cho mắt yếu hoặc ngoài nắng",
	},
];

const VALID_MODES = new Set<AppearanceMode>(["system", "light", "dark"]);
const VALID_PALETTES = new Set<AppearancePalette>([
	"editorial",
	"paper",
	"sakura",
	"screentone",
	"contrast",
]);
const VALID_LAYOUTS = new Set<AppearanceLayout>([
	"classic",
	"mangadex",
	"cinematic",
	"compact",
]);
const VALID_MOTIONS = new Set<MotionLevel>(["system", "full", "subtle", "off"]);
const VALID_TRANSITIONS = new Set<ReaderTransition>(["slide", "fade", "none"]);

function getOsPrefersDark(): boolean {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function getOsPrefersReducedMotion(): boolean {
	if (typeof window === "undefined" || !window.matchMedia) return false;
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function sanitizeAppearance(raw: unknown): AppearanceState {
	if (!raw || typeof raw !== "object") return DEFAULT_APPEARANCE;
	const obj = raw as Record<string, unknown>;
	return {
		mode: VALID_MODES.has(obj.mode as AppearanceMode)
			? (obj.mode as AppearanceMode)
			: DEFAULT_APPEARANCE.mode,
		palette: VALID_PALETTES.has(obj.palette as AppearancePalette)
			? (obj.palette as AppearancePalette)
			: DEFAULT_APPEARANCE.palette,
		layout: VALID_LAYOUTS.has(obj.layout as AppearanceLayout)
			? (obj.layout as AppearanceLayout)
			: DEFAULT_APPEARANCE.layout,
		motion: VALID_MOTIONS.has(obj.motion as MotionLevel)
			? (obj.motion as MotionLevel)
			: DEFAULT_APPEARANCE.motion,
		singleKeyShortcuts:
			typeof obj.singleKeyShortcuts === "boolean"
				? obj.singleKeyShortcuts
				: DEFAULT_APPEARANCE.singleKeyShortcuts,
		readerTransition: VALID_TRANSITIONS.has(
			obj.readerTransition as ReaderTransition,
		)
			? (obj.readerTransition as ReaderTransition)
			: DEFAULT_APPEARANCE.readerTransition,
		effects:
			typeof obj.effects === "boolean"
				? obj.effects
				: DEFAULT_APPEARANCE.effects,
	};
}

function readInitialAppearance(): AppearanceState {
	try {
		const saved = localStorage.getItem(APPEARANCE_STORAGE_KEY);
		if (saved) {
			return sanitizeAppearance(JSON.parse(saved));
		}
		// Migrate legacy `theme` key: if it matches current OS scheme, treat as "system"
		const legacyTheme = localStorage.getItem("theme");
		const legacySingleKey = localStorage.getItem("manga_single_key_shortcuts");
		const osDark = getOsPrefersDark();
		let mode: AppearanceMode = "system";
		if (legacyTheme === "dark" || legacyTheme === "light") {
			const osMode = osDark ? "dark" : "light";
			mode = legacyTheme === osMode ? "system" : legacyTheme;
		}
		const migrated: AppearanceState = {
			...DEFAULT_APPEARANCE,
			mode,
			singleKeyShortcuts:
				legacySingleKey === "false"
					? false
					: legacySingleKey === "true"
						? true
						: DEFAULT_APPEARANCE.singleKeyShortcuts,
		};
		try {
			localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(migrated));
		} catch {
			// ignore write errors
		}
		return migrated;
	} catch {
		return DEFAULT_APPEARANCE;
	}
}

function saveAppearance(state: AppearanceState): void {
	try {
		localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(state));
	} catch {
		// ignore quota / blocked storage
	}
}

export function resolveMode(
	mode: AppearanceMode,
	osDark: boolean,
): "light" | "dark" {
	if (mode === "system") return osDark ? "dark" : "light";
	return mode;
}

export function resolveMotion(
	motion: MotionLevel,
	osReduced: boolean,
): "full" | "subtle" | "off" {
	if (motion === "system") return osReduced ? "off" : "full";
	return motion;
}

export function applyAppearanceToDom(
	resolvedMode: "light" | "dark",
	palette: AppearancePalette,
	resolvedMotion: "full" | "subtle" | "off",
	layout: AppearanceLayout = DEFAULT_APPEARANCE.layout,
): void {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	root.classList.toggle("dark", resolvedMode === "dark");
	root.dataset.palette = palette;
	root.dataset.layout = layout;
	root.dataset.motion = resolvedMotion;
	root.style.colorScheme = resolvedMode;

	const themeColor =
		THEME_COLOR_MAP[palette]?.[resolvedMode] ??
		THEME_COLOR_MAP.editorial[resolvedMode];
	let meta = document.querySelector<HTMLMetaElement>(
		'meta[name="theme-color"]',
	);
	if (!meta) {
		meta = document.createElement("meta");
		meta.name = "theme-color";
		document.head.appendChild(meta);
	}
	meta.content = themeColor;
}

export interface AppearanceContextValue extends AppearanceState {
	resolvedMode: "light" | "dark";
	resolvedMotion: "full" | "subtle" | "off";
	isDark: boolean;
	isPreviewing: boolean;
	updateAppearance: (patch: Partial<AppearanceState>) => void;
	previewAppearance: (patch: Partial<AppearanceState> | null) => void;
	clearPreview: () => void;
	setMode: (mode: AppearanceMode) => void;
	setPalette: (palette: AppearancePalette) => void;
	setLayout: (layout: AppearanceLayout) => void;
	setMotion: (motion: MotionLevel) => void;
	setSingleKeyShortcuts: (enabled: boolean) => void;
	setReaderTransition: (transition: ReaderTransition) => void;
	setEffects: (enabled: boolean) => void;
	toggleTheme: () => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export const AppearanceProvider: React.FC<{ children: React.ReactNode }> = ({
	children,
}) => {
	const [state, setState] = useState<AppearanceState>(readInitialAppearance);
	const [previewPatch, setPreviewPatch] =
		useState<Partial<AppearanceState> | null>(null);
	const [osDark, setOsDark] = useState<boolean>(getOsPrefersDark);
	const [osReduced, setOsReduced] = useState<boolean>(
		getOsPrefersReducedMotion,
	);
	const stateRef = useRef(state);
	const osDarkRef = useRef(osDark);
	const osReducedRef = useRef(osReduced);
	stateRef.current = state;
	osDarkRef.current = osDark;
	osReducedRef.current = osReduced;

	const effective = useMemo<AppearanceState>(
		() => (previewPatch ? { ...state, ...previewPatch } : state),
		[state, previewPatch],
	);

	const resolvedMode = resolveMode(effective.mode, osDark);
	const resolvedMotion = resolveMotion(effective.motion, osReduced);

	// Sync DOM attributes synchronously whenever effective appearance or OS changes
	useEffect(() => {
		applyAppearanceToDom(
			resolvedMode,
			effective.palette,
			resolvedMotion,
			effective.layout,
		);
	}, [resolvedMode, effective.palette, resolvedMotion, effective.layout]);

	// Listen for OS prefers-color-scheme and prefers-reduced-motion changes
	useEffect(() => {
		if (typeof window === "undefined" || !window.matchMedia) return;
		const darkMq = window.matchMedia("(prefers-color-scheme: dark)");
		const motionMq = window.matchMedia("(prefers-reduced-motion: reduce)");

		const onDarkChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
		const onMotionChange = (e: MediaQueryListEvent) => setOsReduced(e.matches);

		darkMq.addEventListener("change", onDarkChange);
		motionMq.addEventListener("change", onMotionChange);
		return () => {
			darkMq.removeEventListener("change", onDarkChange);
			motionMq.removeEventListener("change", onMotionChange);
		};
	}, []);

	// Cross-tab storage synchronization
	useEffect(() => {
		const onStorage = (e: StorageEvent) => {
			if (e.key !== APPEARANCE_STORAGE_KEY || !e.newValue) return;
			try {
				setState(sanitizeAppearance(JSON.parse(e.newValue)));
			} catch {
				// ignore malformed cross-tab value
			}
		};
		window.addEventListener("storage", onStorage);
		return () => window.removeEventListener("storage", onStorage);
	}, []);

	const updateAppearance = useCallback((patch: Partial<AppearanceState>) => {
		const next = sanitizeAppearance({ ...stateRef.current, ...patch });
		stateRef.current = next;
		saveAppearance(next);
		// Synchronously commit DOM attributes so document.startViewTransition captures the new frame.
		applyAppearanceToDom(
			resolveMode(next.mode, osDarkRef.current),
			next.palette,
			resolveMotion(next.motion, osReducedRef.current),
			next.layout,
		);
		setPreviewPatch(null);
		setState(next);
	}, []);

	const previewAppearance = useCallback(
		(patch: Partial<AppearanceState> | null) => {
			setPreviewPatch(patch);
		},
		[],
	);

	const clearPreview = useCallback(() => {
		setPreviewPatch(null);
	}, []);

	const setMode = useCallback(
		(mode: AppearanceMode) => updateAppearance({ mode }),
		[updateAppearance],
	);
	const setPalette = useCallback(
		(palette: AppearancePalette) => updateAppearance({ palette }),
		[updateAppearance],
	);
	const setLayout = useCallback(
		(layout: AppearanceLayout) => updateAppearance({ layout }),
		[updateAppearance],
	);
	const setMotion = useCallback(
		(motion: MotionLevel) => updateAppearance({ motion }),
		[updateAppearance],
	);
	const setSingleKeyShortcuts = useCallback(
		(singleKeyShortcuts: boolean) => updateAppearance({ singleKeyShortcuts }),
		[updateAppearance],
	);
	const setReaderTransition = useCallback(
		(readerTransition: ReaderTransition) =>
			updateAppearance({ readerTransition }),
		[updateAppearance],
	);
	const setEffects = useCallback(
		(effects: boolean) => updateAppearance({ effects }),
		[updateAppearance],
	);
	const toggleTheme = useCallback(() => {
		const nextMode =
			resolveMode(state.mode, osDark) === "dark" ? "light" : "dark";
		updateAppearance({ mode: nextMode });
	}, [state.mode, osDark, updateAppearance]);

	const value = useMemo<AppearanceContextValue>(
		() => ({
			...effective,
			resolvedMode,
			resolvedMotion,
			isDark: resolvedMode === "dark",
			isPreviewing: previewPatch !== null,
			updateAppearance,
			previewAppearance,
			clearPreview,
			setMode,
			setPalette,
			setLayout,
			setMotion,
			setSingleKeyShortcuts,
			setReaderTransition,
			setEffects,
			toggleTheme,
		}),
		[
			effective,
			resolvedMode,
			resolvedMotion,
			previewPatch,
			updateAppearance,
			previewAppearance,
			clearPreview,
			setMode,
			setPalette,
			setLayout,
			setMotion,
			setSingleKeyShortcuts,
			setReaderTransition,
			setEffects,
			toggleTheme,
		],
	);

	return (
		<AppearanceContext.Provider value={value}>
			{children}
		</AppearanceContext.Provider>
	);
};

export function useAppearance(): AppearanceContextValue {
	const ctx = useContext(AppearanceContext);
	if (!ctx) {
		throw new Error("useAppearance must be used inside <AppearanceProvider>");
	}
	return ctx;
}
