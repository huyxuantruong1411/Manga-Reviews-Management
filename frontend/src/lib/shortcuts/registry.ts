export type ShortcutScope =
	| "global"
	| "library"
	| "detail"
	| "reader"
	| "hitl"
	| "queue"
	| "tierboard"
	| "editor";

export type ShortcutGroup =
	| "Điều hướng"
	| "Trang này"
	| "Đọc"
	| "Duyệt"
	| "Giao diện";

export interface Shortcut {
	id: string;
	scope: ShortcutScope;
	/**
	 * Key expression using lowercase tokens joined by `+`, and chords separated by space.
	 * Examples: `"4"`, `"mod+k"`, `"g l"`, `"shift+t"`, `"?"`, ``"ctrl+`"``.
	 */
	keys: string;
	label: string;
	group: ShortcutGroup;
	allowRepeat?: boolean;
	allowInInput?: boolean;
	/** When true, `allowRepeat` is forcibly disabled to protect against repeated writes. */
	writesData?: boolean;
	/** When false, shortcut does not execute and appears dimmed in ShortcutHelp. */
	enabled?: boolean;
	/** Optional reason displayed in ShortcutHelp when disabled. */
	disabledReason?: string;
	/** When true, bypasses the open-modal guard (e.g. Esc / global mod+k checks its own logic). */
	ignoreModalGuard?: boolean;
	/** Priority tie-breaker when multiple active shortcuts match (higher wins). */
	priority?: number;
	handler: (e: KeyboardEvent) => void;
}

export interface ParsedKeyStep {
	raw: string;
	key: string;
	mod: boolean;
	ctrl: boolean;
	meta: boolean;
	alt: boolean;
	shift: boolean;
	isLetterOrControl: boolean;
}

const EDITABLE_SELECTOR =
	'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"]';

const NATIVE_ACTIVATION_SELECTOR =
	'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]';

const ARROW_WIDGET_SELECTOR =
	'[role="tablist"], [role="radiogroup"], [role="slider"], [role="menu"], [role="menubar"], [role="listbox"], [role="tree"], [role="grid"]';

const MODAL_OVERLAY_SELECTOR =
	'[role="dialog"], [role="alertdialog"], [data-radix-menu-content], [data-overlay-open="true"]';

const ARROW_NAV_KEYS = new Set([
	"arrowup",
	"arrowdown",
	"arrowleft",
	"arrowright",
	"home",
	"end",
]);

const ALWAYS_ALLOWED_WITHOUT_SINGLE_KEY = new Set([
	"arrowup",
	"arrowdown",
	"arrowleft",
	"arrowright",
	"escape",
	"home",
	"end",
	"pageup",
	"pagedown",
]);

const KEY_CODE_MAP: Record<string, string> = {
	Space: " ",
	Backquote: "`",
	Slash: "/",
	Backslash: "\\",
	Comma: ",",
	Period: ".",
	Minus: "-",
	Equal: "=",
	Escape: "escape",
	Enter: "enter",
	ArrowUp: "arrowup",
	ArrowDown: "arrowdown",
	ArrowLeft: "arrowleft",
	ArrowRight: "arrowright",
	Home: "home",
	End: "end",
	PageUp: "pageup",
	PageDown: "pagedown",
};

const PUNCTUATION_KEYS = new Set([
	"?",
	"+",
	"_",
	"-",
	"=",
	",",
	".",
	"/",
	"\\",
	"`",
]);

export function isMacPlatform(): boolean {
	if (typeof navigator === "undefined") return false;
	return /mac|iphone|ipad|ipod/i.test(
		navigator.platform || navigator.userAgent,
	);
}

export function isModifierShortcut(keys: string): boolean {
	const firstStep = parseKeySequence(keys)[0];
	return Boolean(
		firstStep && (firstStep.mod || firstStep.ctrl || firstStep.meta),
	);
}

export function isEditableTarget(target: EventTarget | null): boolean {
	const resolveElement = (node: EventTarget | null): Element | null => {
		if (!node) return null;
		if (node instanceof Element) return node;
		if (node instanceof Node) return node.parentElement;
		return null;
	};

	const rawEl = resolveElement(target);
	const el =
		!rawEl || rawEl === document.body || rawEl === document.documentElement
			? typeof document !== "undefined"
				? document.activeElement
				: rawEl
			: rawEl;

	if (!el) return false;
	if (el instanceof HTMLElement && el.isContentEditable) return true;
	if (el.closest(EDITABLE_SELECTOR)) return true;
	if (el.closest(".ProseMirror, .review-editor-container")) return true;
	return false;
}

export function hasOpenModalOrMenu(): boolean {
	if (typeof document === "undefined") return false;
	return Boolean(document.querySelector(MODAL_OVERLAY_SELECTOR));
}

export function isNativeWidgetKey(e: KeyboardEvent): boolean {
	const target = e.target;
	if (!(target instanceof HTMLElement)) return false;
	const lower = e.key.toLowerCase();
	if (
		(lower === "enter" || e.key === " ") &&
		target.closest(NATIVE_ACTIVATION_SELECTOR)
	) {
		return true;
	}
	if (ARROW_NAV_KEYS.has(lower) && target.closest(ARROW_WIDGET_SELECTOR)) {
		return true;
	}
	return false;
}

export function parseKeyStep(step: string): ParsedKeyStep {
	const trimmed = step.trim();
	const parts = trimmed === "+" ? ["+"] : trimmed.split("+");
	let mod = false;
	let ctrl = false;
	let meta = false;
	let alt = false;
	let shift = false;
	let key = "";

	for (const part of parts) {
		const lower = part.toLowerCase();
		if (lower === "mod") mod = true;
		else if (lower === "ctrl" || lower === "control") ctrl = true;
		else if (lower === "meta" || lower === "cmd") meta = true;
		else if (lower === "alt") alt = true;
		else if (lower === "shift") shift = true;
		else if (lower === "space") key = " ";
		else if (lower === "esc") key = "escape";
		else if (lower === "plus") key = "+";
		else key = lower;
	}

	const isLetterOrControl =
		/^[a-z]$/.test(key) ||
		key === " " ||
		key === "enter" ||
		key === "escape" ||
		key.startsWith("arrow") ||
		key === "home" ||
		key === "end" ||
		key === "pageup" ||
		key === "pagedown" ||
		key === "tab";

	return {
		raw: trimmed,
		key,
		mod,
		ctrl,
		meta,
		alt,
		shift,
		isLetterOrControl,
	};
}

export function parseKeySequence(keys: string): ParsedKeyStep[] {
	// Split on spaces while preserving literal "space" token
	return keys.trim().split(/\s+/).filter(Boolean).map(parseKeyStep);
}

/**
 * Normalizes KeyboardEvent key to lowercase ASCII, falling back to `e.code`
 * for non-Latin keyboard layouts (Japanese, Russian, etc.).
 */
export function normalizeEventKey(e: KeyboardEvent): string {
	const k = e.key;
	if (k && k.length === 1 && k.charCodeAt(0) < 128) {
		return k.toLowerCase();
	}
	if (k && k.length > 1) {
		const lower = k.toLowerCase();
		if (
			lower.startsWith("arrow") ||
			lower === "escape" ||
			lower === "enter" ||
			lower === "home" ||
			lower === "end" ||
			lower === "pageup" ||
			lower === "pagedown" ||
			lower === "tab" ||
			lower === "backspace" ||
			lower === "delete"
		) {
			return lower;
		}
	}
	if (e.code) {
		if (e.code.startsWith("Key") && e.code.length === 4) {
			return e.code[3].toLowerCase();
		}
		if (e.code.startsWith("Digit") && e.code.length === 6) {
			return e.code[5];
		}
		if (KEY_CODE_MAP[e.code]) {
			return KEY_CODE_MAP[e.code];
		}
	}
	return (k || "").toLowerCase();
}

export function matchesKeyStep(e: KeyboardEvent, step: ParsedKeyStep): boolean {
	const hasMod = e.ctrlKey || e.metaKey;

	// Step 3: modifier checks
	if (step.mod && !hasMod) return false;
	if (step.ctrl && !e.ctrlKey) return false;
	if (step.meta && !e.metaKey) return false;
	if (step.alt && !e.altKey) return false;
	if (!step.mod && !step.ctrl && !step.meta && hasMod) return false;
	if (!step.alt && e.altKey) return false;

	const eventKey = normalizeEventKey(e);

	// Special match for `+` (also matches `=` without shift on standard keyboards)
	if (step.key === "+") {
		if (e.key === "+" || e.key === "=") return true;
		if (e.code === "Equal" || e.code === "NumpadAdd") return true;
		return false;
	}
	// Special match for `-` (also matches `_`)
	if (step.key === "-") {
		if (e.key === "-" || e.key === "_") return true;
		if (e.code === "Minus" || e.code === "NumpadSubtract") return true;
		return false;
	}
	// Punctuation keys ignore shiftKey (e.g. `?` requires shift on US layout)
	if (PUNCTUATION_KEYS.has(step.key)) {
		return e.key === step.key || eventKey === step.key;
	}

	if (eventKey !== step.key) return false;

	// For letters and control keys, shiftKey must match strictly (`t` != `shift+t`)
	if (step.isLetterOrControl && e.shiftKey !== step.shift) {
		return false;
	}

	return true;
}

export interface EvaluateShortcutContext {
	singleKeyShortcuts: boolean;
	modalOpen: boolean;
	isTopOverlayHandler?: boolean;
}

/**
 * Mandatory 8-step guard order from 01-keyboard.md.
 * Returns true if the event MUST be ignored for this shortcut.
 */
export function shouldIgnoreForShortcut(
	e: KeyboardEvent,
	step: ParsedKeyStep,
	shortcut: Pick<
		Shortcut,
		"allowInInput" | "allowRepeat" | "writesData" | "ignoreModalGuard"
	>,
	ctx: EvaluateShortcutContext,
): boolean {
	// 1. defaultPrevented
	if (e.defaultPrevented) return true;
	// 2. IME composition
	if (e.isComposing || e.keyCode === 229) return true;
	// 3. Modifier mismatch (handled again inside matchesKeyStep, checked first here)
	const expectsMod = step.mod || step.ctrl || step.meta;
	if (!expectsMod && (e.ctrlKey || e.metaKey)) return true;
	if (!step.alt && e.altKey) return true;
	// 4. Editable input targets
	if (!shortcut.allowInInput && isEditableTarget(e.target)) return true;
	// 5. Native widget keys
	if (isNativeWidgetKey(e)) return true;
	// 6. Open dialog/drawer/menu blocks background shortcuts
	if (ctx.modalOpen && !shortcut.ignoreModalGuard && !ctx.isTopOverlayHandler) {
		return true;
	}
	// 7. Key repeat (writesData forcibly disables allowRepeat)
	const canRepeat = Boolean(shortcut.allowRepeat) && !shortcut.writesData;
	if (e.repeat && !canRepeat) return true;
	// 8. Single-key shortcut preference (WCAG 2.1.4)
	if (
		!ctx.singleKeyShortcuts &&
		!expectsMod &&
		!ALWAYS_ALLOWED_WITHOUT_SINGLE_KEY.has(step.key)
	) {
		return true;
	}

	return false;
}

const DISPLAY_TOKEN_MAP: Record<string, string> = {
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
	escape: "Esc",
	esc: "Esc",
	enter: "Enter",
	space: "Space",
	" ": "Space",
	backquote: "`",
	home: "Home",
	end: "End",
	shift: "Shift",
	alt: "Alt",
	ctrl: "Ctrl",
	control: "Ctrl",
};

/**
 * Formats a shortcut string like `"g l"` or `"mod+k"` into display token groups
 * for rendering with `<Kbd>`.
 */
export function formatShortcutKeys(keys: string): string[][] {
	const isMac = isMacPlatform();
	return keys
		.trim()
		.split(/\s+/)
		.filter(Boolean)
		.map((step) => {
			if (step === "+") return ["+"];
			return step.split("+").map((part) => {
				const lower = part.toLowerCase();
				if (lower === "mod") return isMac ? "⌘" : "Ctrl";
				if (lower === "meta" || lower === "cmd") return isMac ? "⌘" : "Meta";
				if (DISPLAY_TOKEN_MAP[lower]) return DISPLAY_TOKEN_MAP[lower];
				if (part.length === 1) return part.toUpperCase();
				return part;
			});
		});
}
