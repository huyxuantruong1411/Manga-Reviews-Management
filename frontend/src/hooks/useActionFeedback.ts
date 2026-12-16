import { useCallback, useEffect, useRef, useState } from "react";
import { type ApiErrorDetail, apiErrorDetail } from "@/api/client";
import { useAlert } from "@/hooks/useAlert";

export interface ActionErrorState extends ApiErrorDetail {
	id: string;
	hasRetry: boolean;
}

export interface ActionUndoState {
	id: string;
	message: string;
}

export function useActionFeedback() {
	const { showToast } = useAlert();
	const [inlineError, setInlineError] = useState<ActionErrorState | null>(null);
	const [undoState, setUndoState] = useState<ActionUndoState | null>(null);
	const retryRef = useRef<(() => unknown) | null>(null);
	const undoFnRef = useRef<(() => unknown) | null>(null);
	const undoTimerRef = useRef<number | null>(null);

	const clearUndoTimer = useCallback(() => {
		if (undoTimerRef.current !== null && typeof window !== "undefined") {
			window.clearTimeout(undoTimerRef.current);
			undoTimerRef.current = null;
		}
	}, []);

	useEffect(() => {
		return () => clearUndoTimer();
	}, [clearUndoTimer]);

	const clearError = useCallback(() => {
		setInlineError(null);
		retryRef.current = null;
	}, []);

	const dismissUndo = useCallback(() => {
		clearUndoTimer();
		setUndoState(null);
		undoFnRef.current = null;
	}, [clearUndoTimer]);

	const notifySuccess = useCallback(
		(message: string) => {
			setInlineError(null);
			retryRef.current = null;
			showToast(message, "success");
		},
		[showToast],
	);

	const notifyError = useCallback(
		(error: unknown, fallback: string, onRetry?: () => unknown) => {
			const detail = apiErrorDetail(error, fallback);
			retryRef.current = onRetry ?? null;
			setInlineError({
				...detail,
				id: `err-${Date.now()}`,
				hasRetry: Boolean(onRetry),
			});
			const prefix = detail.code ? `[${detail.code}] ` : "";
			showToast(`${prefix}${detail.message}`, "error");
			return detail;
		},
		[showToast],
	);

	const notifyUndo = useCallback(
		(message: string, onUndo: () => unknown, durationMs = 8000) => {
			clearUndoTimer();
			undoFnRef.current = onUndo;
			setUndoState({ id: `undo-${Date.now()}`, message });
			showToast(message, "info");
			if (typeof window !== "undefined") {
				undoTimerRef.current = window.setTimeout(() => {
					setUndoState(null);
					undoFnRef.current = null;
					undoTimerRef.current = null;
				}, durationMs);
			}
		},
		[clearUndoTimer, showToast],
	);

	const retryLast = useCallback(async () => {
		const fn = retryRef.current;
		if (!fn) return;
		setInlineError(null);
		await fn();
	}, []);

	const triggerUndo = useCallback(async () => {
		const fn = undoFnRef.current;
		dismissUndo();
		if (!fn) return;
		await fn();
		showToast("Đã hoàn tác thao tác vừa rồi.", "success");
	}, [dismissUndo, showToast]);

	return {
		inlineError,
		undoState,
		clearError,
		dismissUndo,
		notifySuccess,
		notifyError,
		notifyUndo,
		retryLast,
		triggerUndo,
	};
}
