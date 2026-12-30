import { arrayMove } from "@dnd-kit/helpers";
import {
	type BoardState,
	findItemContainer,
	getContainerItemIds,
	isValidContainerId,
	moveItems,
} from "./model";

export interface FlexWrapDragEvent {
	operation: {
		canceled: boolean;
		source: {
			id: string | number;
			group?: string | number;
			index?: number;
		} | null;
		target: {
			id: string | number;
			shape?: {
				center: { x: number; y: number };
				boundingRectangle: {
					top: number;
					bottom: number;
					left: number;
					right: number;
				};
			} | null;
		} | null;
		shape?: {
			current: { center: { x: number; y: number } };
		} | null;
		position: {
			current: { x: number; y: number };
		};
	};
}

/**
 * Horizontal flex-wrap multi-container drag-over move resolver.
 * - Container drops (row label / empty row space) always append to end.
 * - Same-container drops reorder cleanly via `arrayMove`.
 * - Cross-container card drops pick before/after using horizontal center X & row Y bounds.
 * - Returns the exact same `state` reference when nothing changes (prevents jitter).
 */
export function resolveFlexWrapDragMove(
	state: BoardState,
	event: FlexWrapDragEvent,
): BoardState {
	const { source, target, canceled } = event.operation;
	if (!source || !target || canceled) return state;

	const sourceId = String(source.id);
	const targetId = String(target.id);
	if (sourceId === targetId) return state;

	const sourceContainer = findItemContainer(state, sourceId);
	if (!sourceContainer) return state;

	if (isValidContainerId(state, targetId)) {
		const targetList = getContainerItemIds(state, targetId) ?? [];
		if (
			sourceContainer === targetId &&
			targetList[targetList.length - 1] === sourceId
		) {
			return state;
		}
		return moveItems(state, [sourceId], targetId);
	}

	const targetContainer = findItemContainer(state, targetId);
	if (!targetContainer) return state;

	const sourceList = getContainerItemIds(state, sourceContainer) ?? [];
	const targetList = getContainerItemIds(state, targetContainer) ?? [];
	const sourceIdx = sourceList.indexOf(sourceId);
	const targetIdx = targetList.indexOf(targetId);
	if (sourceIdx === -1 || targetIdx === -1) return state;

	if (sourceContainer === targetContainer) {
		const reordered = arrayMove(sourceList, sourceIdx, targetIdx);
		if (reordered === sourceList) return state;
		return moveItems(state, [sourceId], targetContainer, targetIdx);
	}

	const pos =
		event.operation.shape?.current.center ?? event.operation.position.current;
	let insertAfter = false;
	if (target.shape) {
		const rect = target.shape.boundingRectangle;
		if (pos.y > rect.bottom) {
			insertAfter = true;
		} else if (pos.y < rect.top) {
			insertAfter = false;
		} else {
			insertAfter = Math.round(pos.x) > Math.round(target.shape.center.x);
		}
	}

	const insertIdx = Math.min(
		targetList.length,
		targetIdx + (insertAfter ? 1 : 0),
	);
	return moveItems(state, [sourceId], targetContainer, insertIdx);
}

/**
 * Collapse a multi-selected drag group contiguously at the anchor card's preview slot,
 * ordered by the snapshot's visual board order.
 */
export function collapseDraggedGroup(
	preview: BoardState,
	snapshot: BoardState,
	anchorId: string,
	groupIds: readonly string[],
): BoardState {
	if (groupIds.length <= 1) return preview;
	const targetContainer = findItemContainer(preview, anchorId);
	if (!targetContainer) return preview;
	const previewTarget = getContainerItemIds(preview, targetContainer);
	if (!previewTarget) return preview;

	const groupSet = new Set(groupIds);
	const anchorIdx = previewTarget.indexOf(anchorId);
	if (anchorIdx === -1) return preview;

	// Compute desired index of the contiguous group inside targetContainer after removing group members
	let nonGroupBefore = 0;
	for (let i = 0; i < anchorIdx; i += 1) {
		if (!groupSet.has(previewTarget[i])) {
			nonGroupBefore += 1;
		}
	}

	// Start from snapshot so visual ordering matches what the user selected, then insert group
	const originalTarget = getContainerItemIds(snapshot, targetContainer) ?? [];
	const originalNonGroup = originalTarget.filter((id) => !groupSet.has(id));
	let rawInsertIndex = originalTarget.length;
	if (nonGroupBefore < originalNonGroup.length) {
		const nextItemId = previewTarget
			.slice(anchorIdx + 1)
			.find((id) => !groupSet.has(id));
		if (nextItemId) {
			const idxInOriginal = originalTarget.indexOf(nextItemId);
			rawInsertIndex =
				idxInOriginal === -1 ? originalTarget.length : idxInOriginal;
		}
	}

	// Move preview back to non-group order by taking anchor's non-group neighbors directly from preview
	const baseNonGroupIds = previewTarget.filter((id) => !groupSet.has(id));
	const movingOrdered: string[] = [];
	const seen = new Set<string>();
	for (const row of snapshot.rows) {
		for (const id of row.itemIds) {
			if (groupSet.has(id) && !seen.has(id)) {
				movingOrdered.push(id);
				seen.add(id);
			}
		}
	}
	for (const id of snapshot.poolIds) {
		if (groupSet.has(id) && !seen.has(id)) {
			movingOrdered.push(id);
			seen.add(id);
		}
	}
	for (const id of snapshot.excludedIds) {
		if (groupSet.has(id) && !seen.has(id)) {
			movingOrdered.push(id);
			seen.add(id);
		}
	}

	// Insert into preview's non-group target list at `nonGroupBefore`
	if (rawInsertIndex < 0) return preview;
	const nextTarget = [
		...baseNonGroupIds.slice(0, nonGroupBefore),
		...movingOrdered,
		...baseNonGroupIds.slice(nonGroupBefore),
	];

	return {
		rows: preview.rows.map((row) =>
			row.id === targetContainer
				? { ...row, itemIds: nextTarget }
				: { ...row, itemIds: row.itemIds.filter((id) => !groupSet.has(id)) },
		),
		poolIds:
			targetContainer === "pool"
				? nextTarget
				: preview.poolIds.filter((id) => !groupSet.has(id)),
		excludedIds:
			targetContainer === "excluded"
				? nextTarget
				: preview.excludedIds.filter((id) => !groupSet.has(id)),
	};
}
