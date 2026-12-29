export interface ShouldIgnoreOptions {
	allowMod?: boolean;
	allowAlt?: boolean;
	allowInInput?: boolean;
	allowRepeat?: boolean;
	ignoreWhenModalOpen?: boolean;
}

const EDITABLE_SELECTOR =
	'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"]';

const NATIVE_ACTIVATION_SELECTOR =
	'button, a[href], [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"]';

const ARROW_WIDGET_SELECTOR =
	'[role="tablist"], [role="radiogroup"], [role="slider"], [role="menu"], [role="menubar"], [role="listbox"]';

const ARROW_NAV_KEYS = new Set([
	"arrowup",
	"arrowdown",
	"arrowleft",
	"arrowright",
	"home",
	"end",
]);

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	if (target.isContentEditable) return true;
	return Boolean(target.closest(EDITABLE_SELECTOR));
}

function isNativeWidgetKey(e: KeyboardEvent): boolean {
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

/**
 * Shared guard for window-level keyboard shortcuts following 01-keyboard.md:
 * 1. defaultPrevented
 * 2. IME composition (isComposing / keyCode 229)
 * 3. Modifier keys (ctrl/meta/alt) unless explicitly allowed
 * 4. Editable targets (input/textarea/select/contenteditable/textbox/combobox)
 * 5. Native widget keys (Enter/Space on controls, arrows in tablist/menu/listbox/slider)
 * 6. Open modal dialog/alertdialog
 * 7. Key repeat unless explicitly allowed
 */
export function shouldIgnoreKeyEvent(
	e: KeyboardEvent,
	options: ShouldIgnoreOptions = {},
): boolean {
	const {
		allowMod = false,
		allowAlt = false,
		allowInInput = false,
		allowRepeat = false,
		ignoreWhenModalOpen = true,
	} = options;

	if (e.defaultPrevented) return true;
	if (e.isComposing || e.keyCode === 229) return true;
	if (!allowMod && (e.ctrlKey || e.metaKey)) return true;
	if (!allowAlt && e.altKey) return true;
	if (!allowInInput && isEditableTarget(e.target)) return true;
	if (isNativeWidgetKey(e)) return true;
	if (ignoreWhenModalOpen) {
		const modal = document.querySelector(
			'[role="dialog"], [role="alertdialog"]',
		);
		if (modal) return true;
	}
	if (e.repeat && !allowRepeat) return true;

	return false;
}
