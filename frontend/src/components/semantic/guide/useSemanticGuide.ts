import { useCallback, useEffect, useState } from "react";
import {
	GUIDE_TOUR_STEPS,
	type GuideTabKey,
	getStepIndexForTab,
} from "./guideContent";

export const GUIDE_HINTS_STORAGE_KEY = "semantic_lab_help_hints";
export const GUIDE_BANNER_COLLAPSED_KEY = "semantic_lab_guide_banner_collapsed";
export const GUIDE_LAST_STEP_STORAGE_KEY = "semantic_lab_tour_last_step";
export const GUIDE_EVENT_NAME = "semantic:guide-changed";

export function readStoredHintsEnabled(): boolean {
	if (typeof window === "undefined") return false;
	try {
		return window.localStorage.getItem(GUIDE_HINTS_STORAGE_KEY) === "1";
	} catch {
		return false;
	}
}

export function writeStoredHintsEnabled(next: boolean): void {
	if (typeof window === "undefined") return;
	try {
		if (next) {
			window.localStorage.setItem(GUIDE_HINTS_STORAGE_KEY, "1");
		} else {
			window.localStorage.removeItem(GUIDE_HINTS_STORAGE_KEY);
		}
		window.dispatchEvent(new CustomEvent(GUIDE_EVENT_NAME));
	} catch {
		// Bỏ qua nếu môi trường chặn localStorage
	}
}

function readStoredBannerCollapsed(): boolean {
	if (typeof window === "undefined") return false;
	try {
		return window.localStorage.getItem(GUIDE_BANNER_COLLAPSED_KEY) === "1";
	} catch {
		return false;
	}
}

function readStoredLastStep(): number | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.localStorage.getItem(GUIDE_LAST_STEP_STORAGE_KEY);
		if (raw === null) return null;
		const parsed = Number.parseInt(raw, 10);
		if (
			Number.isNaN(parsed) ||
			parsed < 0 ||
			parsed >= GUIDE_TOUR_STEPS.length
		) {
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
}

function persistLastStep(stepIndex: number | null): void {
	if (typeof window === "undefined") return;
	try {
		if (stepIndex === null) {
			window.localStorage.removeItem(GUIDE_LAST_STEP_STORAGE_KEY);
		} else {
			window.localStorage.setItem(
				GUIDE_LAST_STEP_STORAGE_KEY,
				String(stepIndex),
			);
		}
	} catch {
		// Bỏ qua lỗi lưu trữ
	}
}

interface UseSemanticGuideOptions {
	activeTab: GuideTabKey;
	activeSub?: string | null;
	onNavigate: (tab: GuideTabKey, sub?: string | null) => void;
}

export function useSemanticGuide({
	activeTab,
	activeSub,
	onNavigate,
}: UseSemanticGuideOptions) {
	const [hintsEnabled, setHintsEnabledState] = useState<boolean>(() =>
		readStoredHintsEnabled(),
	);
	const [bannerCollapsed, setBannerCollapsedState] = useState<boolean>(() =>
		readStoredBannerCollapsed(),
	);
	const [tourOpen, setTourOpen] = useState(false);
	const [tourStepIndex, setTourStepIndex] = useState(0);
	const [lastSavedStep, setLastSavedStep] = useState<number | null>(() =>
		readStoredLastStep(),
	);
	const [dimBackdrop, setDimBackdrop] = useState(true);

	useEffect(() => {
		const syncFromStorage = () => {
			setHintsEnabledState(readStoredHintsEnabled());
		};
		window.addEventListener(GUIDE_EVENT_NAME, syncFromStorage);
		window.addEventListener("storage", syncFromStorage);
		return () => {
			window.removeEventListener(GUIDE_EVENT_NAME, syncFromStorage);
			window.removeEventListener("storage", syncFromStorage);
		};
	}, []);

	const setHintsEnabled = useCallback((next: boolean) => {
		setHintsEnabledState(next);
		writeStoredHintsEnabled(next);
		if (next) {
			setBannerCollapsedState(false);
			try {
				window.localStorage.removeItem(GUIDE_BANNER_COLLAPSED_KEY);
			} catch {
				// ignore
			}
		}
	}, []);

	const toggleHints = useCallback(() => {
		setHintsEnabled(!hintsEnabled);
	}, [hintsEnabled, setHintsEnabled]);

	const setBannerCollapsed = useCallback((collapsed: boolean) => {
		setBannerCollapsedState(collapsed);
		if (typeof window === "undefined") return;
		try {
			if (collapsed) {
				window.localStorage.setItem(GUIDE_BANNER_COLLAPSED_KEY, "1");
			} else {
				window.localStorage.removeItem(GUIDE_BANNER_COLLAPSED_KEY);
			}
		} catch {
			// ignore
		}
	}, []);

	const goToStep = useCallback(
		(rawIndex: number) => {
			const clamped = Math.max(
				0,
				Math.min(GUIDE_TOUR_STEPS.length - 1, rawIndex),
			);
			const target = GUIDE_TOUR_STEPS[clamped];
			if (!target) return;
			setTourStepIndex(clamped);
			setLastSavedStep(clamped);
			persistLastStep(clamped);
			if (
				target.tab !== activeTab ||
				(target.sub && target.sub !== activeSub)
			) {
				onNavigate(target.tab, target.sub ?? null);
			}
		},
		[activeSub, activeTab, onNavigate],
	);

	const startTour = useCallback(
		(stepIndex = 0) => {
			setTourOpen(true);
			goToStep(stepIndex);
		},
		[goToStep],
	);

	const startTourById = useCallback(
		(stepId: string) => {
			const idx = GUIDE_TOUR_STEPS.findIndex((s) => s.id === stepId);
			startTour(idx >= 0 ? idx : 0);
		},
		[startTour],
	);

	const startTabTour = useCallback(() => {
		startTour(getStepIndexForTab(activeTab, activeSub));
	}, [activeSub, activeTab, startTour]);

	const resumeTour = useCallback(() => {
		startTour(lastSavedStep ?? 0);
	}, [lastSavedStep, startTour]);

	const nextStep = useCallback(() => {
		if (tourStepIndex >= GUIDE_TOUR_STEPS.length - 1) {
			setTourOpen(false);
			setLastSavedStep(null);
			persistLastStep(null);
			return;
		}
		goToStep(tourStepIndex + 1);
	}, [goToStep, tourStepIndex]);

	const prevStep = useCallback(() => {
		if (tourStepIndex <= 0) return;
		goToStep(tourStepIndex - 1);
	}, [goToStep, tourStepIndex]);

	const closeTour = useCallback((resetProgress = false) => {
		setTourOpen(false);
		if (resetProgress) {
			setLastSavedStep(null);
			persistLastStep(null);
		}
	}, []);

	useEffect(() => {
		if (!tourOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			const target = e.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			if (e.key === "ArrowRight") {
				e.preventDefault();
				nextStep();
			} else if (e.key === "ArrowLeft") {
				e.preventDefault();
				prevStep();
			} else if (e.key === "Escape") {
				e.preventDefault();
				closeTour(false);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [closeTour, nextStep, prevStep, tourOpen]);

	return {
		hintsEnabled,
		setHintsEnabled,
		toggleHints,
		bannerCollapsed,
		setBannerCollapsed,
		tourOpen,
		tourStepIndex,
		lastSavedStep,
		dimBackdrop,
		setDimBackdrop,
		startTour,
		startTourById,
		startTabTour,
		resumeTour,
		goToStep,
		nextStep,
		prevStep,
		closeTour,
	};
}
