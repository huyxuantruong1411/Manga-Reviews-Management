import { useCallback, useEffect, useRef, useState } from "react";

export interface ReviewDraftPayload {
	title: string;
	contentJson: unknown;
	savedAt: number;
}

export interface UseDraftOptions {
	storageKey: string;
	title: string;
	contentJson: unknown;
	initialTitle: string;
	initialContent: unknown;
	serverUpdatedAt?: string;
	debounceMs?: number;
}

export interface UseDraftResult {
	isDirty: boolean;
	lastSavedAt: Date | null;
	restorableDraft: ReviewDraftPayload | null;
	markSaved: (savedTitle: string, savedContent: unknown) => void;
	restoreDraft: () => ReviewDraftPayload | null;
	discardDraft: () => void;
	notifyContentChange: (nextContent: unknown) => void;
	syncInitialContentBaseline: (normalizedContent: unknown) => void;
}

function safeSerialize(value: unknown): string {
	try {
		return JSON.stringify(value ?? null);
	} catch {
		return "";
	}
}

function readDraftFromStorage(key: string): ReviewDraftPayload | null {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as Partial<ReviewDraftPayload>;
		if (
			typeof parsed !== "object" ||
			parsed === null ||
			typeof parsed.title !== "string" ||
			typeof parsed.savedAt !== "number"
		) {
			return null;
		}
		return {
			title: parsed.title,
			contentJson: parsed.contentJson ?? {},
			savedAt: parsed.savedAt,
		};
	} catch {
		return null;
	}
}

function writeDraftToStorage(key: string, payload: ReviewDraftPayload): void {
	try {
		localStorage.setItem(key, JSON.stringify(payload));
	} catch {
		// Ignore quota exceeded / blocked storage errors so editor keeps working
	}
}

function removeDraftFromStorage(key: string): void {
	try {
		localStorage.removeItem(key);
	} catch {
		// Ignore storage access errors
	}
}

export function formatTimeHHMM(dateOrMs: Date | number): string {
	const d = typeof dateOrMs === "number" ? new Date(dateOrMs) : dateOrMs;
	const hh = String(d.getHours()).padStart(2, "0");
	const mm = String(d.getMinutes()).padStart(2, "0");
	return `${hh}:${mm}`;
}

export function useDraft({
	storageKey,
	title,
	contentJson,
	initialTitle,
	initialContent,
	serverUpdatedAt,
	debounceMs = 1000,
}: UseDraftOptions): UseDraftResult {
	const baselineTitleRef = useRef<string>(initialTitle);
	const baselineContentRef = useRef<string>(safeSerialize(initialContent));
	const initialRef = useRef({ initialTitle, initialContent, serverUpdatedAt });
	initialRef.current = { initialTitle, initialContent, serverUpdatedAt };
	const latestTitleRef = useRef<string>(title);
	const latestContentObjRef = useRef<unknown>(contentJson);
	const latestContentStrRef = useRef<string>(safeSerialize(contentJson));
	const hasEditedSinceMountRef = useRef(false);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const isDirtyRef = useRef(false);
	const storageKeyRef = useRef(storageKey);

	const [isDirty, setIsDirty] = useState(false);
	const [lastSavedAt, setLastSavedAt] = useState<Date | null>(() => {
		if (!serverUpdatedAt) return null;
		const ms = Date.parse(serverUpdatedAt);
		return Number.isNaN(ms) ? null : new Date(ms);
	});
	const [restorableDraft, setRestorableDraft] =
		useState<ReviewDraftPayload | null>(null);

	latestTitleRef.current = title;
	storageKeyRef.current = storageKey;

	// Check for a newer local draft when storageKey changes (mount or review switch)
	useEffect(() => {
		const {
			initialTitle: initTitle,
			initialContent: initContent,
			serverUpdatedAt: srvUpdatedAt,
		} = initialRef.current;
		baselineTitleRef.current = initTitle;
		baselineContentRef.current = safeSerialize(initContent);
		latestContentObjRef.current = initContent;
		latestContentStrRef.current = safeSerialize(initContent);
		hasEditedSinceMountRef.current = false;
		isDirtyRef.current = false;
		setIsDirty(false);

		if (srvUpdatedAt) {
			const ms = Date.parse(srvUpdatedAt);
			setLastSavedAt(Number.isNaN(ms) ? null : new Date(ms));
		} else {
			setLastSavedAt(null);
		}

		const stored = readDraftFromStorage(storageKey);
		if (!stored) {
			setRestorableDraft(null);
			return;
		}
		const serverMs = srvUpdatedAt ? Date.parse(srvUpdatedAt) : 0;
		const isNewerThanServer =
			Number.isNaN(serverMs) || stored.savedAt >= serverMs;
		const storedContentStr = safeSerialize(stored.contentJson);
		const isDifferent =
			stored.title !== initTitle ||
			storedContentStr !== baselineContentRef.current;

		if (isNewerThanServer && isDifferent) {
			setRestorableDraft(stored);
		} else {
			removeDraftFromStorage(storageKey);
			setRestorableDraft(null);
		}
	}, [storageKey]);

	const flushDraft = useCallback(() => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		if (!isDirtyRef.current) return;
		writeDraftToStorage(storageKeyRef.current, {
			title: latestTitleRef.current,
			contentJson: latestContentObjRef.current,
			savedAt: Date.now(),
		});
	}, []);

	const scheduleDraftSave = useCallback(() => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
		}
		timerRef.current = setTimeout(() => {
			timerRef.current = null;
			if (!isDirtyRef.current) return;
			writeDraftToStorage(storageKeyRef.current, {
				title: latestTitleRef.current,
				contentJson: latestContentObjRef.current,
				savedAt: Date.now(),
			});
		}, debounceMs);
	}, [debounceMs]);

	const recomputeDirty = useCallback(() => {
		const dirty =
			latestTitleRef.current !== baselineTitleRef.current ||
			latestContentStrRef.current !== baselineContentRef.current;
		isDirtyRef.current = dirty;
		setIsDirty(dirty);
		if (dirty) {
			hasEditedSinceMountRef.current = true;
			scheduleDraftSave();
		} else if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
	}, [scheduleDraftSave]);

	// Watch title changes
	useEffect(() => {
		if (title !== baselineTitleRef.current || hasEditedSinceMountRef.current) {
			recomputeDirty();
		}
	}, [title, recomputeDirty]);

	// Watch editor content changes (via explicit callback from TipTap update event)
	const notifyContentChange = useCallback(
		(nextContent: unknown) => {
			latestContentObjRef.current = nextContent;
			latestContentStrRef.current = safeSerialize(nextContent);
			recomputeDirty();
		},
		[recomputeDirty],
	);

	// Align empty/loaded baseline with TipTap's normalized JSON document before user edits
	const syncInitialContentBaseline = useCallback(
		(normalizedContent: unknown) => {
			if (hasEditedSinceMountRef.current || isDirtyRef.current) return;
			const serialized = safeSerialize(normalizedContent);
			baselineContentRef.current = serialized;
			latestContentObjRef.current = normalizedContent;
			latestContentStrRef.current = serialized;
		},
		[],
	);

	// Flush pending draft synchronously on unmount (handles fast sidebar navigation)
	useEffect(() => {
		return () => {
			flushDraft();
		};
	}, [flushDraft]);

	// Warn user before closing tab / refreshing while unsaved changes exist
	useEffect(() => {
		if (!isDirty) return;
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			flushDraft();
			e.preventDefault();
			e.returnValue = "";
		};
		window.addEventListener("beforeunload", onBeforeUnload);
		return () => window.removeEventListener("beforeunload", onBeforeUnload);
	}, [isDirty, flushDraft]);

	const markSaved = useCallback((savedTitle: string, savedContent: unknown) => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		baselineTitleRef.current = savedTitle;
		latestTitleRef.current = savedTitle;
		latestContentObjRef.current = savedContent;
		latestContentStrRef.current = safeSerialize(savedContent);
		baselineContentRef.current = latestContentStrRef.current;
		hasEditedSinceMountRef.current = false;
		isDirtyRef.current = false;
		setIsDirty(false);
		setRestorableDraft(null);
		setLastSavedAt(new Date());
		removeDraftFromStorage(storageKeyRef.current);
		// Also clean up any ":new" draft key for the same manga after creating a review
		const match = storageKeyRef.current.match(/^(review-draft:[^:]+):/);
		if (match) {
			removeDraftFromStorage(`${match[1]}:new`);
		}
	}, []);

	const restoreDraft = useCallback((): ReviewDraftPayload | null => {
		if (!restorableDraft) return null;
		const draft = restorableDraft;
		setRestorableDraft(null);
		latestTitleRef.current = draft.title;
		latestContentObjRef.current = draft.contentJson;
		latestContentStrRef.current = safeSerialize(draft.contentJson);
		hasEditedSinceMountRef.current = true;
		isDirtyRef.current = true;
		setIsDirty(true);
		return draft;
	}, [restorableDraft]);

	const discardDraft = useCallback(() => {
		removeDraftFromStorage(storageKeyRef.current);
		setRestorableDraft(null);
	}, []);

	return {
		isDirty,
		lastSavedAt,
		restorableDraft,
		markSaved,
		restoreDraft,
		discardDraft,
		notifyContentChange,
		syncInitialContentBaseline,
	};
}
