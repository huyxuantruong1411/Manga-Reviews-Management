import type React from "react";
import {
	createContext,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	hasOpenModalOrMenu,
	isModifierShortcut,
	matchesKeyStep,
	parseKeySequence,
	type Shortcut,
	type ShortcutScope,
	shouldIgnoreForShortcut,
} from "@/lib/shortcuts/registry";

const CHORD_TIMEOUT_MS = 1200;
const CHORD_HINT_DELAY_MS = 400;
export const SINGLE_KEY_STORAGE_KEY = "manga_single_key_shortcuts";

export interface PendingChordState {
	prefix: string;
	visible: boolean;
	candidates: Shortcut[];
}

export interface ShortcutContextValue {
	activeScopes: ShortcutScope[];
	shortcuts: Shortcut[];
	singleKeyShortcuts: boolean;
	setSingleKeyShortcuts: (enabled: boolean) => void;
	pendingChord: PendingChordState | null;
	helpOpen: boolean;
	setHelpOpen: (open: boolean) => void;
	openCommandPalette: () => void;
	setCommandPaletteOpener: (fn: (() => void) | null) => void;
	pushScope: (id: string, scope: ShortcutScope) => void;
	popScope: (id: string) => void;
	registerShortcuts: (id: string, items: Shortcut[]) => void;
	unregisterShortcuts: (id: string) => void;
}

const ShortcutContext = createContext<ShortcutContextValue | null>(null);

function readInitialSingleKeyPref(): boolean {
	try {
		const rawAppearance = localStorage.getItem("appearance.v1");
		if (rawAppearance) {
			const parsed = JSON.parse(rawAppearance) as {
				singleKeyShortcuts?: unknown;
			};
			if (typeof parsed.singleKeyShortcuts === "boolean") {
				return parsed.singleKeyShortcuts;
			}
		}
		const legacy = localStorage.getItem(SINGLE_KEY_STORAGE_KEY);
		if (legacy === "false") return false;
		if (legacy === "true") return true;
	} catch {
		// ignore storage errors
	}
	return false;
}

const SCOPE_ORDER: Record<ShortcutScope, number> = {
	global: 0,
	library: 1,
	detail: 1,
	hitl: 2,
	queue: 2,
	tierboard: 2,
	editor: 3,
	reader: 4,
};

export interface ShortcutProviderProps {
	children: React.ReactNode;
	singleKeyShortcutsOverride?: boolean;
	onSingleKeyShortcutsChange?: (enabled: boolean) => void;
}

export const ShortcutProvider: React.FC<ShortcutProviderProps> = ({
	children,
	singleKeyShortcutsOverride,
	onSingleKeyShortcutsChange,
}) => {
	const [localSingleKey, setLocalSingleKey] = useState<boolean>(
		readInitialSingleKeyPref,
	);
	const singleKeyShortcuts = singleKeyShortcutsOverride ?? localSingleKey;
	const [helpOpen, setHelpOpen] = useState(false);
	const [pendingChord, setPendingChord] = useState<PendingChordState | null>(
		null,
	);
	const [scopeVersion, setScopeVersion] = useState(0);
	const [shortcutVersion, setShortcutVersion] = useState(0);

	const scopeMapRef = useRef<Map<string, ShortcutScope>>(new Map());
	const shortcutMapRef = useRef<Map<string, Shortcut[]>>(new Map());
	const commandPaletteOpenerRef = useRef<(() => void) | null>(null);
	const pendingPrefixRef = useRef<string | null>(null);
	const chordTimeoutRef = useRef<number | null>(null);
	const chordHintTimerRef = useRef<number | null>(null);
	const singleKeyRef = useRef(singleKeyShortcuts);
	singleKeyRef.current = singleKeyShortcuts;

	const setSingleKeyShortcuts = useCallback(
		(enabled: boolean) => {
			if (onSingleKeyShortcutsChange) {
				onSingleKeyShortcutsChange(enabled);
			} else {
				setLocalSingleKey(enabled);
				try {
					localStorage.setItem(SINGLE_KEY_STORAGE_KEY, String(enabled));
				} catch {
					// ignore storage errors
				}
			}
		},
		[onSingleKeyShortcutsChange],
	);

	const clearPendingChord = useCallback(() => {
		pendingPrefixRef.current = null;
		if (chordTimeoutRef.current !== null) {
			window.clearTimeout(chordTimeoutRef.current);
			chordTimeoutRef.current = null;
		}
		if (chordHintTimerRef.current !== null) {
			window.clearTimeout(chordHintTimerRef.current);
			chordHintTimerRef.current = null;
		}
		setPendingChord(null);
	}, []);

	const pushScope = useCallback((id: string, scope: ShortcutScope) => {
		scopeMapRef.current.set(id, scope);
		setScopeVersion((v) => v + 1);
	}, []);

	const popScope = useCallback((id: string) => {
		if (scopeMapRef.current.delete(id)) {
			setScopeVersion((v) => v + 1);
		}
	}, []);

	const registerShortcuts = useCallback((id: string, items: Shortcut[]) => {
		shortcutMapRef.current.set(id, items);
		setShortcutVersion((v) => v + 1);
	}, []);

	const unregisterShortcuts = useCallback((id: string) => {
		if (shortcutMapRef.current.delete(id)) {
			setShortcutVersion((v) => v + 1);
		}
	}, []);

	const setCommandPaletteOpener = useCallback((fn: (() => void) | null) => {
		commandPaletteOpenerRef.current = fn;
	}, []);

	const openCommandPalette = useCallback(() => {
		commandPaletteOpenerRef.current?.();
	}, []);

	// biome-ignore lint/correctness/useExhaustiveDependencies: scopeVersion triggers recompute from ref map
	const activeScopes = useMemo<ShortcutScope[]>(() => {
		const set = new Set<ShortcutScope>(["global"]);
		for (const scope of scopeMapRef.current.values()) {
			set.add(scope);
		}
		return Array.from(set).sort((a, b) => SCOPE_ORDER[b] - SCOPE_ORDER[a]);
	}, [scopeVersion]);

	const activeScopesRef = useRef<ShortcutScope[]>(activeScopes);
	activeScopesRef.current = activeScopes;

	// biome-ignore lint/correctness/useExhaustiveDependencies: shortcutVersion triggers recompute from ref map
	const shortcuts = useMemo<Shortcut[]>(() => {
		const all: Shortcut[] = [];
		for (const items of shortcutMapRef.current.values()) {
			all.push(...items);
		}
		return all;
	}, [shortcutVersion]);

	// Clear any pending chord when entering editor or disabling single-key shortcuts
	useEffect(() => {
		if (activeScopes.includes("editor") || !singleKeyShortcuts) {
			clearPendingChord();
		}
	}, [activeScopes, singleKeyShortcuts, clearPendingChord]);

	// Single global window keydown listener for the entire application
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const scopes = activeScopesRef.current;
			const isReaderActive = scopes.includes("reader");
			const isEditorActive =
				scopes.includes("editor") ||
				(typeof document !== "undefined" &&
					Boolean(document.querySelector(".review-editor-container")));
			const modalOpen = hasOpenModalOrMenu();
			const allowSingleKey = singleKeyRef.current && !isEditorActive;

			if (isEditorActive && pendingPrefixRef.current) {
				clearPendingChord();
			}

			// Collect eligible shortcuts respecting scope suppression:
			// - When editor is active, suppress ALL non-modifier shortcuts (except Escape).
			// - When reader is active, suppress global single-key/chord shortcuts
			//   (keep mod+* and reader-scoped shortcuts including `?`).
			const eligible: Shortcut[] = [];
			for (const items of shortcutMapRef.current.values()) {
				for (const item of items) {
					if (!scopes.includes(item.scope)) continue;
					if (isEditorActive) {
						const firstStep = parseKeySequence(item.keys)[0];
						const isEsc = firstStep?.key === "escape";
						if (!isModifierShortcut(item.keys) && !isEsc) continue;
					} else if (isReaderActive && item.scope === "global") {
						if (!isModifierShortcut(item.keys)) continue;
					}
					eligible.push(item);
				}
			}

			// Higher scope order wins, then explicit priority
			eligible.sort((a, b) => {
				const scopeDiff = SCOPE_ORDER[b.scope] - SCOPE_ORDER[a.scope];
				if (scopeDiff !== 0) return scopeDiff;
				return (b.priority ?? 0) - (a.priority ?? 0);
			});

			// 1. Check active 2-key chord completion first
			const prefix = pendingPrefixRef.current;
			if (prefix) {
				if (e.key === "Escape") {
					clearPendingChord();
					return;
				}
				const chordMatches = eligible.filter((s) => {
					const steps = parseKeySequence(s.keys);
					return steps.length === 2 && steps[0].raw.toLowerCase() === prefix;
				});
				for (const item of chordMatches) {
					const steps = parseKeySequence(item.keys);
					const second = steps[1];
					if (
						shouldIgnoreForShortcut(e, second, item, {
							singleKeyShortcuts: allowSingleKey,
							modalOpen,
						})
					) {
						continue;
					}
					if (matchesKeyStep(e, second)) {
						clearPendingChord();
						if (item.enabled === false) {
							e.preventDefault();
							return;
						}
						e.preventDefault();
						item.handler(e);
						return;
					}
				}
				// Any non-matching key clears pending chord
				clearPendingChord();
			}

			// 2. Check single-step shortcuts
			for (const item of eligible) {
				const steps = parseKeySequence(item.keys);
				if (steps.length !== 1) continue;
				const step = steps[0];
				if (
					shouldIgnoreForShortcut(e, step, item, {
						singleKeyShortcuts: allowSingleKey,
						modalOpen,
					})
				) {
					continue;
				}
				if (matchesKeyStep(e, step)) {
					if (item.enabled === false) {
						return;
					}
					item.handler(e);
					return;
				}
			}

			// 3. Check 2-key chord starters (e.g. `g`)
			if (!allowSingleKey) return;
			const starterGroups = new Map<string, Shortcut[]>();
			for (const item of eligible) {
				const steps = parseKeySequence(item.keys);
				if (steps.length !== 2) continue;
				const first = steps[0];
				if (
					shouldIgnoreForShortcut(e, first, item, {
						singleKeyShortcuts: allowSingleKey,
						modalOpen,
					})
				) {
					continue;
				}
				if (matchesKeyStep(e, first)) {
					const key = first.raw.toLowerCase();
					const list = starterGroups.get(key) ?? [];
					list.push(item);
					starterGroups.set(key, list);
				}
			}

			if (starterGroups.size > 0) {
				const [matchedPrefix, candidates] = starterGroups.entries().next()
					.value as [string, Shortcut[]];
				e.preventDefault();
				pendingPrefixRef.current = matchedPrefix;
				chordHintTimerRef.current = window.setTimeout(() => {
					if (pendingPrefixRef.current === matchedPrefix) {
						setPendingChord({
							prefix: matchedPrefix,
							visible: true,
							candidates,
						});
					}
				}, CHORD_HINT_DELAY_MS);
				chordTimeoutRef.current = window.setTimeout(() => {
					clearPendingChord();
				}, CHORD_TIMEOUT_MS);
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			clearPendingChord();
		};
	}, [clearPendingChord]);

	const value = useMemo<ShortcutContextValue>(
		() => ({
			activeScopes,
			shortcuts,
			singleKeyShortcuts,
			setSingleKeyShortcuts,
			pendingChord,
			helpOpen,
			setHelpOpen,
			openCommandPalette,
			setCommandPaletteOpener,
			pushScope,
			popScope,
			registerShortcuts,
			unregisterShortcuts,
		}),
		[
			activeScopes,
			shortcuts,
			singleKeyShortcuts,
			setSingleKeyShortcuts,
			pendingChord,
			helpOpen,
			openCommandPalette,
			setCommandPaletteOpener,
			pushScope,
			popScope,
			registerShortcuts,
			unregisterShortcuts,
		],
	);

	return (
		<ShortcutContext.Provider value={value}>
			{children}
		</ShortcutContext.Provider>
	);
};

export function useShortcuts(): ShortcutContextValue {
	const ctx = useContext(ShortcutContext);
	if (!ctx) {
		throw new Error("useShortcuts must be used inside <ShortcutProvider>");
	}
	return ctx;
}

export function useOptionalShortcuts(): ShortcutContextValue | null {
	return useContext(ShortcutContext);
}

export function useShortcutScope(scope: ShortcutScope, active = true): void {
	const id = useId();
	const ctx = useOptionalShortcuts();
	const pushScope = ctx?.pushScope;
	const popScope = ctx?.popScope;

	useEffect(() => {
		if (!active || !pushScope || !popScope) return;
		pushScope(id, scope);
		return () => popScope(id);
	}, [active, id, popScope, pushScope, scope]);
}

export function useRegisterShortcuts(items: Shortcut[], active = true): void {
	const id = useId();
	const ctx = useOptionalShortcuts();
	const registerShortcuts = ctx?.registerShortcuts;
	const unregisterShortcuts = ctx?.unregisterShortcuts;

	// Store latest items in ref so handlers stay fresh without thrashing registry map
	const itemsRef = useRef(items);
	itemsRef.current = items;

	// Create stable key signature so we only bump context version when metadata changes
	const signature = items
		.map(
			(s) =>
				`${s.id}:${s.scope}:${s.keys}:${s.label}:${s.enabled === false ? 0 : 1}:${s.disabledReason ?? ""}`,
		)
		.join("|");

	// biome-ignore lint/correctness/useExhaustiveDependencies: signature tracks metadata changes
	useEffect(() => {
		if (!active || !registerShortcuts || !unregisterShortcuts) return;
		const proxied = itemsRef.current.map((item) => ({
			...item,
			handler: (e: KeyboardEvent) => {
				const live = itemsRef.current.find((x) => x.id === item.id);
				live?.handler(e);
			},
		}));
		registerShortcuts(id, proxied);
		return () => unregisterShortcuts(id);
	}, [active, id, registerShortcuts, unregisterShortcuts, signature]);
}
