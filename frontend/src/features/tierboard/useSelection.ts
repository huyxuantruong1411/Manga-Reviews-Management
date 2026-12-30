import { useCallback, useRef, useState } from "react";

export interface UseSelectionResult {
	selectedIds: ReadonlySet<string>;
	handleCardClick: (
		id: string,
		containerItemIds: readonly string[],
		event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
	) => void;
	clearSelection: () => void;
	selectOnly: (ids: readonly string[]) => void;
	pruneMissing: (validIds: ReadonlySet<string>) => void;
}

export function useSelection(): UseSelectionResult {
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const anchorRef = useRef<{
		id: string;
		containerIds: readonly string[];
	} | null>(null);

	const handleCardClick = useCallback(
		(
			id: string,
			containerItemIds: readonly string[],
			event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
		) => {
			if (
				event.shiftKey &&
				anchorRef.current &&
				containerItemIds.includes(anchorRef.current.id)
			) {
				const from = containerItemIds.indexOf(anchorRef.current.id);
				const to = containerItemIds.indexOf(id);
				if (from !== -1 && to !== -1) {
					const [start, end] = from < to ? [from, to] : [to, from];
					const range = containerItemIds.slice(start, end + 1);
					setSelectedIds(new Set(range));
					return;
				}
			}
			if (event.ctrlKey || event.metaKey) {
				setSelectedIds((prev) => {
					const next = new Set(prev);
					if (next.has(id)) next.delete(id);
					else next.add(id);
					return next;
				});
				anchorRef.current = { id, containerIds: containerItemIds };
				return;
			}
			anchorRef.current = { id, containerIds: containerItemIds };
			setSelectedIds((prev) =>
				prev.size === 1 && prev.has(id) ? new Set() : new Set([id]),
			);
		},
		[],
	);

	const clearSelection = useCallback(() => {
		setSelectedIds((prev) => (prev.size === 0 ? prev : new Set()));
		anchorRef.current = null;
	}, []);

	const selectOnly = useCallback((ids: readonly string[]) => {
		setSelectedIds(new Set(ids));
	}, []);

	const pruneMissing = useCallback((validIds: ReadonlySet<string>) => {
		setSelectedIds((prev) => {
			if (prev.size === 0) return prev;
			let changed = false;
			const next = new Set<string>();
			for (const id of prev) {
				if (validIds.has(id)) next.add(id);
				else changed = true;
			}
			return changed ? next : prev;
		});
	}, []);

	return {
		selectedIds,
		handleCardClick,
		clearSelection,
		selectOnly,
		pruneMissing,
	};
}
