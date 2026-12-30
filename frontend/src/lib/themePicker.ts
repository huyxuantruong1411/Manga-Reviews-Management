export const OPEN_THEME_PICKER_EVENT = "appearance:open-theme-picker";

/**
 * Opens the quick theme & palette picker dialog (`CommandPalette` theme page).
 */
export function openThemePicker(): void {
	if (typeof window === "undefined") return;
	window.dispatchEvent(new CustomEvent(OPEN_THEME_PICKER_EVENT));
}
