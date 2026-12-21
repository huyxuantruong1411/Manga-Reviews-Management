import { useCallback, useEffect, useState } from "react";

export type Theme = "light" | "dark";

const THEME_EVENT = "manga:theme-changed";

function readInitialTheme(): Theme {
	try {
		const saved = localStorage.getItem("theme");
		if (saved === "light" || saved === "dark") return saved;
	} catch {
		// ignore storage errors
	}
	if (
		typeof window !== "undefined" &&
		window.matchMedia("(prefers-color-scheme: dark)").matches
	) {
		return "dark";
	}
	return "light";
}

function applyThemeToDom(theme: Theme) {
	const root = window.document.documentElement;
	if (theme === "dark") {
		root.classList.add("dark");
	} else {
		root.classList.remove("dark");
	}
	try {
		localStorage.setItem("theme", theme);
	} catch {
		// ignore storage errors
	}
}

export function useTheme() {
	const [theme, setThemeState] = useState<Theme>(readInitialTheme);

	useEffect(() => {
		applyThemeToDom(theme);
	}, [theme]);

	useEffect(() => {
		const onThemeChanged = (e: Event) => {
			const next = (e as CustomEvent<Theme>).detail;
			if (next === "light" || next === "dark") {
				setThemeState(next);
			}
		};
		window.addEventListener(THEME_EVENT, onThemeChanged);
		return () => window.removeEventListener(THEME_EVENT, onThemeChanged);
	}, []);

	const setTheme = useCallback((next: Theme) => {
		setThemeState(next);
		applyThemeToDom(next);
		window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: next }));
	}, []);

	const toggleTheme = useCallback(() => {
		setTheme(theme === "light" ? "dark" : "light");
	}, [theme, setTheme]);

	return { theme, setTheme, toggleTheme, isDark: theme === "dark" };
}
