import { useCallback, useState } from "react";
import { areBoardStatesEqual, type BoardState } from "./model";

const MAX_HISTORY_STEPS = 100;

export interface BoardSnapshot<TMeta = unknown> {
	board: BoardState;
	meta?: TMeta;
}

interface HistoryInternal<TMeta> {
	entries: Array<BoardSnapshot<TMeta>>;
	index: number;
}

export interface UseBoardHistoryResult<TMeta> {
	present: BoardSnapshot<TMeta>;
	board: BoardState;
	canUndo: boolean;
	canRedo: boolean;
	commit: (
		nextBoard: BoardState,
		nextMeta?: TMeta,
		options?: { skipIfBoardEqual?: boolean },
	) => boolean;
	undo: () => BoardSnapshot<TMeta> | null;
	redo: () => BoardSnapshot<TMeta> | null;
	reset: (initial: BoardSnapshot<TMeta>) => void;
}

export function useBoardHistory<TMeta = undefined>(
	initial: BoardSnapshot<TMeta>,
	isMetaEqual?: (a: TMeta | undefined, b: TMeta | undefined) => boolean,
): UseBoardHistoryResult<TMeta> {
	const [state, setState] = useState<HistoryInternal<TMeta>>(() => ({
		entries: [initial],
		index: 0,
	}));

	const present = state.entries[state.index] ?? initial;

	const commit = useCallback(
		(
			nextBoard: BoardState,
			nextMeta?: TMeta,
			options?: { skipIfBoardEqual?: boolean },
		): boolean => {
			let committed = false;
			setState((prev) => {
				const current = prev.entries[prev.index];
				if (!current) return prev;
				const resolvedMeta = nextMeta !== undefined ? nextMeta : current.meta;
				const boardSame = areBoardStatesEqual(current.board, nextBoard);
				const metaSame = isMetaEqual
					? isMetaEqual(current.meta, resolvedMeta)
					: Object.is(current.meta, resolvedMeta);
				if (boardSame && (options?.skipIfBoardEqual || metaSame)) {
					return prev;
				}
				const trimmed = prev.entries.slice(0, prev.index + 1);
				trimmed.push({ board: nextBoard, meta: resolvedMeta });
				const capped =
					trimmed.length > MAX_HISTORY_STEPS
						? trimmed.slice(trimmed.length - MAX_HISTORY_STEPS)
						: trimmed;
				committed = true;
				return { entries: capped, index: capped.length - 1 };
			});
			return committed;
		},
		[isMetaEqual],
	);

	const undo = useCallback((): BoardSnapshot<TMeta> | null => {
		let target: BoardSnapshot<TMeta> | null = null;
		setState((prev) => {
			if (prev.index <= 0) return prev;
			const nextIdx = prev.index - 1;
			target = prev.entries[nextIdx];
			return { ...prev, index: nextIdx };
		});
		return target;
	}, []);

	const redo = useCallback((): BoardSnapshot<TMeta> | null => {
		let target: BoardSnapshot<TMeta> | null = null;
		setState((prev) => {
			if (prev.index >= prev.entries.length - 1) return prev;
			const nextIdx = prev.index + 1;
			target = prev.entries[nextIdx];
			return { ...prev, index: nextIdx };
		});
		return target;
	}, []);

	const reset = useCallback((nextInitial: BoardSnapshot<TMeta>) => {
		setState({ entries: [nextInitial], index: 0 });
	}, []);

	return {
		present,
		board: present.board,
		canUndo: state.index > 0,
		canRedo: state.index < state.entries.length - 1,
		commit,
		undo,
		redo,
		reset,
	};
}
