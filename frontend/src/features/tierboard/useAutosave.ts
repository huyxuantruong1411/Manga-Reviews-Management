import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker } from "react-router-dom";

export type AutosaveStatus =
	| "idle"
	| "pending"
	| "saving"
	| "saved"
	| "error"
	| "conflict";

export interface StoredDraft<TSnapshot> {
	snapshot: TSnapshot;
	baseRevision: number;
	savedAt: number;
}

export interface UseAutosaveOptions<TSnapshot> {
	entityKey: string | null;
	initialRevision: number;
	debounceMs?: number;
	maxRetries?: number;
	enableRouteBlocker?: boolean;
	serializeDraft: (snapshot: TSnapshot) => unknown;
	saveFn: (
		snapshot: TSnapshot,
		expectedRevision: number,
	) => Promise<{ revision: number }>;
	fetchLatestRevisionFn?: () => Promise<number>;
	isConflictError?: (err: unknown) => boolean;
}

export interface UseAutosaveResult<TSnapshot> {
	status: AutosaveStatus;
	revision: number;
	lastSavedAt: Date | null;
	errorMessage: string | null;
	hasUnsavedChanges: boolean;
	restorableDraft: StoredDraft<TSnapshot> | null;
	queueSave: (snapshot: TSnapshot) => void;
	flush: () => Promise<boolean>;
	retry: () => Promise<boolean>;
	forceOverwrite: () => Promise<boolean>;
	discardRestorableDraft: () => void;
	acceptRestorableDraft: () => StoredDraft<TSnapshot> | null;
	resetSync: (newRevision: number) => void;
	blockerState: "unblocked" | "blocked" | "proceeding";
	stayBlocked: () => void;
	proceedBlocked: () => void;
	saveAndProceedBlocked: () => Promise<void>;
}

const DEFAULT_DEBOUNCE_MS = 1000;
const DEFAULT_MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 2000;

function defaultIsConflict(err: unknown): boolean {
	if (typeof err === "object" && err !== null && "response" in err) {
		const resp = (err as { response?: { status?: number } }).response;
		return resp?.status === 409;
	}
	return false;
}

function getErrorText(err: unknown): string {
	if (typeof err === "object" && err !== null) {
		const maybeAxios = err as {
			response?: { data?: { detail?: string } };
			message?: string;
		};
		if (maybeAxios.response?.data?.detail) {
			return String(maybeAxios.response.data.detail);
		}
		if (maybeAxios.message) return maybeAxios.message;
	}
	return "Không thể lưu thay đổi lên máy chủ.";
}

function readDraft<TSnapshot>(key: string): StoredDraft<TSnapshot> | null {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<StoredDraft<TSnapshot>>;
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			parsed.snapshot === undefined ||
			typeof parsed.baseRevision !== "number" ||
			typeof parsed.savedAt !== "number"
		) {
			return null;
		}
		return parsed as StoredDraft<TSnapshot>;
	} catch {
		return null;
	}
}

function writeDraft(key: string, payload: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(payload));
	} catch {
		// Ignore storage quota or private-mode errors
	}
}

function removeDraft(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Ignore storage errors
	}
}

/**
 * Single-flight debounced autosave hook for TierBoard & Creator Tierlists.
 * - Never overwrites live UI state on save response (updates ONLY `revision`).
 * - Coalesces edits arriving while a request is in flight into one follow-up save.
 * - Retries transient failures with exponential backoff and backs up drafts to localStorage.
 * - Stops immediately on HTTP 409 conflict and exposes reload / force overwrite actions.
 */
export function useAutosave<TSnapshot>({
	entityKey,
	initialRevision,
	debounceMs = DEFAULT_DEBOUNCE_MS,
	maxRetries = DEFAULT_MAX_RETRIES,
	enableRouteBlocker = true,
	serializeDraft,
	saveFn,
	fetchLatestRevisionFn,
	isConflictError = defaultIsConflict,
}: UseAutosaveOptions<TSnapshot>): UseAutosaveResult<TSnapshot> {
	const [status, setStatus] = useState<AutosaveStatus>("idle");
	const [revision, setRevision] = useState<number>(initialRevision);
	const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [restorableDraft, setRestorableDraft] =
		useState<StoredDraft<TSnapshot> | null>(null);

	const revisionRef = useRef<number>(initialRevision);
	const statusRef = useRef<AutosaveStatus>("idle");
	const pendingSnapshotRef = useRef<TSnapshot | null>(null);
	const inFlightRef = useRef<boolean>(false);
	const dirtyQueuedRef = useRef<boolean>(false);
	const retryCountRef = useRef<number>(0);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const activePromiseRef = useRef<Promise<boolean> | null>(null);
	const entityKeyRef = useRef<string | null>(entityKey);
	const saveFnRef = useRef(saveFn);
	const serializeRef = useRef(serializeDraft);
	const fetchLatestRef = useRef(fetchLatestRevisionFn);
	const conflictCheckRef = useRef(isConflictError);

	saveFnRef.current = saveFn;
	serializeRef.current = serializeDraft;
	fetchLatestRef.current = fetchLatestRevisionFn;
	conflictCheckRef.current = isConflictError;

	const updateStatus = useCallback((next: AutosaveStatus) => {
		statusRef.current = next;
		setStatus(next);
	}, []);

	const clearTimers = useCallback(() => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		if (retryTimerRef.current) {
			clearTimeout(retryTimerRef.current);
			retryTimerRef.current = null;
		}
	}, []);

	const storageKey = entityKey ? `tierboard-draft:${entityKey}` : null;

	// Sync when switching entity/version
	useEffect(() => {
		if (entityKeyRef.current === entityKey) return;
		clearTimers();
		entityKeyRef.current = entityKey;
		revisionRef.current = initialRevision;
		setRevision(initialRevision);
		pendingSnapshotRef.current = null;
		dirtyQueuedRef.current = false;
		retryCountRef.current = 0;
		setErrorMessage(null);
		updateStatus("idle");

		if (storageKey) {
			const draft = readDraft<TSnapshot>(storageKey);
			setRestorableDraft(draft);
		} else {
			setRestorableDraft(null);
		}
	}, [entityKey, initialRevision, storageKey, clearTimers, updateStatus]);

	// Check draft on initial mount
	useEffect(() => {
		if (!storageKey) return;
		const draft = readDraft<TSnapshot>(storageKey);
		if (draft) {
			setRestorableDraft(draft);
		}
		// Only run on mount or storageKey change
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [storageKey]);

	const runSaveLoop = useCallback(async (): Promise<boolean> => {
		if (!entityKeyRef.current) return true;
		if (inFlightRef.current) {
			if (activePromiseRef.current) return activePromiseRef.current;
			return false;
		}

		const runner = (async (): Promise<boolean> => {
			while (dirtyQueuedRef.current && pendingSnapshotRef.current !== null) {
				if (statusRef.current === "conflict") return false;
				const snapshotToSend = pendingSnapshotRef.current;
				const sendRev = revisionRef.current;
				dirtyQueuedRef.current = false;
				inFlightRef.current = true;
				updateStatus("saving");
				setErrorMessage(null);

				try {
					const result = await saveFnRef.current(snapshotToSend, sendRev);
					revisionRef.current = result.revision;
					setRevision(result.revision);
					retryCountRef.current = 0;
					inFlightRef.current = false;

					if (!dirtyQueuedRef.current) {
						pendingSnapshotRef.current = null;
						setLastSavedAt(new Date());
						updateStatus("saved");
						if (entityKeyRef.current) {
							removeDraft(`tierboard-draft:${entityKeyRef.current}`);
						}
						return true;
					}
				} catch (err) {
					inFlightRef.current = false;
					dirtyQueuedRef.current = true;
					if (conflictCheckRef.current(err)) {
						updateStatus("conflict");
						setErrorMessage(
							"Bảng xếp hạng đã thay đổi ở tab hoặc phiên khác (409).",
						);
						return false;
					}

					const msg = getErrorText(err);
					setErrorMessage(msg);
					retryCountRef.current += 1;
					if (retryCountRef.current <= maxRetries) {
						const delay = BASE_BACKOFF_MS * 2 ** (retryCountRef.current - 1);
						updateStatus("error");
						retryTimerRef.current = setTimeout(() => {
							retryTimerRef.current = null;
							void runSaveLoop();
						}, delay);
					} else {
						updateStatus("error");
					}
					return false;
				}
			}
			return statusRef.current !== "error" && statusRef.current !== "conflict";
		})();

		activePromiseRef.current = runner;
		const ok = await runner;
		activePromiseRef.current = null;
		return ok;
	}, [maxRetries, updateStatus]);

	const queueSave = useCallback(
		(snapshot: TSnapshot) => {
			if (!entityKeyRef.current) return;
			pendingSnapshotRef.current = snapshot;
			dirtyQueuedRef.current = true;
			writeDraft(`tierboard-draft:${entityKeyRef.current}`, {
				snapshot: serializeRef.current(snapshot),
				baseRevision: revisionRef.current,
				savedAt: Date.now(),
			});

			if (statusRef.current === "conflict") return;

			if (timerRef.current) clearTimeout(timerRef.current);
			if (retryTimerRef.current) {
				clearTimeout(retryTimerRef.current);
				retryTimerRef.current = null;
			}
			if (!inFlightRef.current) {
				updateStatus("pending");
			}
			timerRef.current = setTimeout(() => {
				timerRef.current = null;
				void runSaveLoop();
			}, debounceMs);
		},
		[debounceMs, runSaveLoop, updateStatus],
	);

	const flush = useCallback(async (): Promise<boolean> => {
		clearTimers();
		if (statusRef.current === "conflict") return false;
		if (inFlightRef.current && activePromiseRef.current) {
			const first = await activePromiseRef.current;
			if (!dirtyQueuedRef.current) return first;
		}
		if (!dirtyQueuedRef.current || pendingSnapshotRef.current === null) {
			return true;
		}
		return runSaveLoop();
	}, [clearTimers, runSaveLoop]);

	const retry = useCallback(async (): Promise<boolean> => {
		clearTimers();
		retryCountRef.current = 0;
		if (!pendingSnapshotRef.current) return true;
		dirtyQueuedRef.current = true;
		if (statusRef.current === "conflict") updateStatus("pending");
		return runSaveLoop();
	}, [clearTimers, runSaveLoop, updateStatus]);

	const forceOverwrite = useCallback(async (): Promise<boolean> => {
		if (!pendingSnapshotRef.current || !fetchLatestRef.current) return false;
		clearTimers();
		try {
			const latestRev = await fetchLatestRef.current();
			revisionRef.current = latestRev;
			setRevision(latestRev);
			dirtyQueuedRef.current = true;
			updateStatus("pending");
			return await runSaveLoop();
		} catch (err) {
			setErrorMessage(getErrorText(err));
			updateStatus("error");
			return false;
		}
	}, [clearTimers, runSaveLoop, updateStatus]);

	const discardRestorableDraft = useCallback(() => {
		if (entityKeyRef.current) {
			removeDraft(`tierboard-draft:${entityKeyRef.current}`);
		}
		setRestorableDraft(null);
	}, []);

	const acceptRestorableDraft =
		useCallback((): StoredDraft<TSnapshot> | null => {
			const draft = restorableDraft;
			setRestorableDraft(null);
			return draft;
		}, [restorableDraft]);

	const resetSync = useCallback(
		(newRevision: number) => {
			clearTimers();
			revisionRef.current = newRevision;
			setRevision(newRevision);
			pendingSnapshotRef.current = null;
			dirtyQueuedRef.current = false;
			retryCountRef.current = 0;
			setErrorMessage(null);
			setRestorableDraft(null);
			updateStatus("idle");
			if (entityKeyRef.current) {
				removeDraft(`tierboard-draft:${entityKeyRef.current}`);
			}
		},
		[clearTimers, updateStatus],
	);

	const hasUnsavedChanges =
		status === "pending" ||
		status === "saving" ||
		status === "error" ||
		status === "conflict";

	// Flush on unmount timer cleanup
	useEffect(() => {
		return () => {
			clearTimers();
		};
	}, [clearTimers]);

	// Warn browser tab close when unsaved edits exist
	useEffect(() => {
		if (!hasUnsavedChanges) return;
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [hasUnsavedChanges]);

	const blocker = useBlocker(enableRouteBlocker && hasUnsavedChanges);

	const stayBlocked = useCallback(() => {
		if (blocker.state === "blocked") blocker.reset();
	}, [blocker]);

	const proceedBlocked = useCallback(() => {
		if (blocker.state === "blocked") blocker.proceed();
	}, [blocker]);

	const saveAndProceedBlocked = useCallback(async () => {
		const ok = await flush();
		if (ok && blocker.state === "blocked") {
			blocker.proceed();
		}
	}, [blocker, flush]);

	return {
		status,
		revision,
		lastSavedAt,
		errorMessage,
		hasUnsavedChanges,
		restorableDraft,
		queueSave,
		flush,
		retry,
		forceOverwrite,
		discardRestorableDraft,
		acceptRestorableDraft,
		resetSync,
		blockerState: blocker.state,
		stayBlocked,
		proceedBlocked,
		saveAndProceedBlocked,
	};
}
