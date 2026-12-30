import type { TierColorKey } from "../../types/tierlist";

export type ContainerId = string; // row_id | "pool" | "excluded"

export const POOL_CONTAINER_ID = "pool";
export const EXCLUDED_CONTAINER_ID = "excluded";

export interface BoardRow {
	id: string;
	label: string;
	colorKey: TierColorKey;
	description: string | null;
	itemIds: string[];
}

export interface BoardState {
	rows: BoardRow[];
	poolIds: string[];
	excludedIds: string[];
}

export function getVisualOrderIds(state: BoardState): string[] {
	const ids: string[] = [];
	for (const row of state.rows) {
		ids.push(...row.itemIds);
	}
	ids.push(...state.poolIds);
	ids.push(...state.excludedIds);
	return ids;
}

export function findItemContainer(
	state: BoardState,
	itemId: string,
): ContainerId | null {
	for (const row of state.rows) {
		if (row.itemIds.includes(itemId)) return row.id;
	}
	if (state.poolIds.includes(itemId)) return POOL_CONTAINER_ID;
	if (state.excludedIds.includes(itemId)) return EXCLUDED_CONTAINER_ID;
	return null;
}

export function getContainerItemIds(
	state: BoardState,
	containerId: ContainerId,
): string[] | null {
	if (containerId === POOL_CONTAINER_ID) return state.poolIds;
	if (containerId === EXCLUDED_CONTAINER_ID) return state.excludedIds;
	const row = state.rows.find((r) => r.id === containerId);
	return row ? row.itemIds : null;
}

export function isValidContainerId(
	state: BoardState,
	containerId: ContainerId,
): boolean {
	return getContainerItemIds(state, containerId) !== null;
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i += 1) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

export function areBoardStatesEqual(a: BoardState, b: BoardState): boolean {
	if (a === b) return true;
	if (a.rows.length !== b.rows.length) return false;
	for (let i = 0; i < a.rows.length; i += 1) {
		const ra = a.rows[i];
		const rb = b.rows[i];
		if (
			ra.id !== rb.id ||
			ra.label !== rb.label ||
			ra.colorKey !== rb.colorKey ||
			(ra.description ?? null) !== (rb.description ?? null) ||
			!arraysEqual(ra.itemIds, rb.itemIds)
		) {
			return false;
		}
	}
	return (
		arraysEqual(a.poolIds, b.poolIds) &&
		arraysEqual(a.excludedIds, b.excludedIds)
	);
}

export function assertBoardInvariants(
	state: BoardState,
	expectedUniverse?: ReadonlySet<string>,
): void {
	const seen = new Map<string, ContainerId>();
	const record = (containerId: ContainerId, ids: readonly string[]) => {
		for (const id of ids) {
			const prev = seen.get(id);
			if (prev !== undefined) {
				throw new Error(
					`Board invariant violation: duplicate item "${id}" in "${prev}" and "${containerId}"`,
				);
			}
			seen.set(id, containerId);
		}
	};

	const rowIds = new Set<string>();
	for (const row of state.rows) {
		if (rowIds.has(row.id)) {
			throw new Error(
				`Board invariant violation: duplicate row id "${row.id}"`,
			);
		}
		rowIds.add(row.id);
		record(row.id, row.itemIds);
	}
	record(POOL_CONTAINER_ID, state.poolIds);
	record(EXCLUDED_CONTAINER_ID, state.excludedIds);

	if (expectedUniverse) {
		for (const id of expectedUniverse) {
			if (!seen.has(id)) {
				throw new Error(
					`Board invariant violation: missing item "${id}" from board state`,
				);
			}
		}
		for (const id of seen.keys()) {
			if (!expectedUniverse.has(id)) {
				throw new Error(
					`Board invariant violation: unexpected item "${id}" in board state`,
				);
			}
		}
	}
}

/**
 * Pure multi-item move preserving prior visual board order across rows -> pool -> excluded.
 * Returns the exact same `state` reference when the resulting board is unchanged.
 */
export function moveItems(
	state: BoardState,
	ids: readonly string[],
	toContainer: ContainerId,
	index?: number,
): BoardState {
	if (ids.length === 0) return state;
	const targetOriginal = getContainerItemIds(state, toContainer);
	if (!targetOriginal) return state;

	const requestedSet = new Set(ids);
	const visualOrder = getVisualOrderIds(state);
	const orderedMoving = visualOrder.filter((id) => requestedSet.has(id));
	if (orderedMoving.length === 0) return state;

	const movingSet = new Set(orderedMoving);
	const targetWithoutMoving = targetOriginal.filter((id) => !movingSet.has(id));

	let insertAt: number;
	if (index === undefined) {
		insertAt = targetWithoutMoving.length;
	} else {
		const clamped = Math.max(0, Math.min(index, targetOriginal.length));
		// Single same-container forward move: index refers to target final slot
		// (matching arrayMove semantics: [A,B,C,D], move B to 2 -> [A,C,B,D]).
		if (
			orderedMoving.length === 1 &&
			targetOriginal.includes(orderedMoving[0])
		) {
			insertAt = Math.max(0, Math.min(clamped, targetWithoutMoving.length));
		} else {
			let nonMovingBefore = 0;
			for (let i = 0; i < clamped && i < targetOriginal.length; i += 1) {
				if (!movingSet.has(targetOriginal[i])) {
					nonMovingBefore += 1;
				}
			}
			insertAt = Math.max(
				0,
				Math.min(nonMovingBefore, targetWithoutMoving.length),
			);
		}
	}

	const nextTarget = [
		...targetWithoutMoving.slice(0, insertAt),
		...orderedMoving,
		...targetWithoutMoving.slice(insertAt),
	];

	let changed = false;
	const nextRows = state.rows.map((row) => {
		const nextItemIds =
			row.id === toContainer
				? nextTarget
				: row.itemIds.filter((id) => !movingSet.has(id));
		if (!arraysEqual(row.itemIds, nextItemIds)) {
			changed = true;
			return { ...row, itemIds: nextItemIds };
		}
		return row;
	});

	const nextPoolIds =
		toContainer === POOL_CONTAINER_ID
			? nextTarget
			: state.poolIds.filter((id) => !movingSet.has(id));
	if (!arraysEqual(state.poolIds, nextPoolIds)) changed = true;

	const nextExcludedIds =
		toContainer === EXCLUDED_CONTAINER_ID
			? nextTarget
			: state.excludedIds.filter((id) => !movingSet.has(id));
	if (!arraysEqual(state.excludedIds, nextExcludedIds)) changed = true;

	if (!changed) return state;

	return {
		rows: nextRows,
		poolIds: arraysEqual(state.poolIds, nextPoolIds)
			? state.poolIds
			: nextPoolIds,
		excludedIds: arraysEqual(state.excludedIds, nextExcludedIds)
			? state.excludedIds
			: nextExcludedIds,
	};
}

export function addRow(
	state: BoardState,
	row: {
		id: string;
		label: string;
		colorKey: TierColorKey;
		description?: string | null;
	},
	placement?: { targetRowId: string; position: "above" | "below" },
): BoardState {
	if (state.rows.some((r) => r.id === row.id)) return state;
	const newRow: BoardRow = {
		id: row.id,
		label: row.label,
		colorKey: row.colorKey,
		description: row.description ?? null,
		itemIds: [],
	};
	const nextRows = [...state.rows];
	if (placement) {
		const targetIdx = nextRows.findIndex((r) => r.id === placement.targetRowId);
		if (targetIdx !== -1) {
			const insertIdx =
				placement.position === "above" ? targetIdx : targetIdx + 1;
			nextRows.splice(insertIdx, 0, newRow);
			return { ...state, rows: nextRows };
		}
	}
	nextRows.push(newRow);
	return { ...state, rows: nextRows };
}

export function removeRow(state: BoardState, rowId: string): BoardState {
	if (state.rows.length <= 1) return state;
	const target = state.rows.find((r) => r.id === rowId);
	if (!target) return state;
	const nextRows = state.rows.filter((r) => r.id !== rowId);
	const nextPoolIds =
		target.itemIds.length > 0
			? [...state.poolIds, ...target.itemIds]
			: state.poolIds;
	return {
		rows: nextRows,
		poolIds: nextPoolIds,
		excludedIds: state.excludedIds,
	};
}

export function moveRow(
	state: BoardState,
	rowId: string,
	direction: "up" | "down",
): BoardState {
	const idx = state.rows.findIndex((r) => r.id === rowId);
	if (idx === -1) return state;
	const targetIdx = direction === "up" ? idx - 1 : idx + 1;
	if (targetIdx < 0 || targetIdx >= state.rows.length) return state;
	const nextRows = [...state.rows];
	const [moved] = nextRows.splice(idx, 1);
	nextRows.splice(targetIdx, 0, moved);
	return { ...state, rows: nextRows };
}

export function updateRow(
	state: BoardState,
	rowId: string,
	patch: Partial<Pick<BoardRow, "label" | "colorKey" | "description">>,
): BoardState {
	const idx = state.rows.findIndex((r) => r.id === rowId);
	if (idx === -1) return state;
	const cur = state.rows[idx];
	const nextLabel = patch.label !== undefined ? patch.label : cur.label;
	const nextColor =
		patch.colorKey !== undefined ? patch.colorKey : cur.colorKey;
	const nextDesc =
		patch.description !== undefined ? patch.description : cur.description;
	if (
		nextLabel === cur.label &&
		nextColor === cur.colorKey &&
		nextDesc === cur.description
	) {
		return state;
	}
	const nextRows = [...state.rows];
	nextRows[idx] = {
		...cur,
		label: nextLabel,
		colorKey: nextColor,
		description: nextDesc,
	};
	return { ...state, rows: nextRows };
}

export function clearRow(state: BoardState, rowId: string): BoardState {
	const idx = state.rows.findIndex((r) => r.id === rowId);
	if (idx === -1) return state;
	const target = state.rows[idx];
	if (target.itemIds.length === 0) return state;
	const nextRows = [...state.rows];
	nextRows[idx] = { ...target, itemIds: [] };
	return {
		rows: nextRows,
		poolIds: [...state.poolIds, ...target.itemIds],
		excludedIds: state.excludedIds,
	};
}
