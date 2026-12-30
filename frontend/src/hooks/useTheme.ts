import { useCallback } from "react";
import { useAppearance } from "./useAppearance";

export type Theme = "light" | "dark";

/**
 * Backward-compatible facade over `useAppearance`.
 */
export function useTheme() {
	const { resolvedMode, setMode, toggleTheme, isDark } = useAppearance();

	const setTheme = useCallback(
		(next: Theme) => {
			setMode(next);
		},
		[setMode],
	);

	return {
		theme: resolvedMode,
		setTheme,
		toggleTheme,
		isDark,
	};
}
