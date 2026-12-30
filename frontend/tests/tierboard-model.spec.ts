import { expect, test } from "@playwright/test";
import {
	addRow,
	assertBoardInvariants,
	type BoardState,
	clearRow,
	findItemContainer,
	getVisualOrderIds,
	moveItems,
	moveRow,
	removeRow,
	updateRow,
} from "../src/features/tierboard/model";

function makeBaseState(): BoardState {
	return {
		rows: [
			{
				id: "S",
				label: "S",
				colorKey: "crimson",
				description: "Masterpiece",
				itemIds: ["m1", "m2", "m3", "m4"],
			},
			{
				id: "A",
				label: "A",
				colorKey: "amber",
				description: null,
				itemIds: ["m5", "m6"],
			},
			{
				id: "B",
				label: "B",
				colorKey: "gold",
				description: null,
				itemIds: [],
			},
		],
		poolIds: ["p1", "p2", "p3"],
		excludedIds: ["e1"],
	};
}

test.describe("TierBoard pure model transformations (WP1 TDD)", () => {
	test("assertBoardInvariants detects valid, duplicated, and lost items", () => {
		const base = makeBaseState();
		const universe = new Set(getVisualOrderIds(base));
		expect(() => assertBoardInvariants(base, universe)).not.toThrow();

		const dup: BoardState = {
			...base,
			poolIds: [...base.poolIds, "m1"],
		};
		expect(() => assertBoardInvariants(dup, universe)).toThrow(/duplicate/i);

		const lost: BoardState = {
			...base,
			excludedIds: [],
		};
		expect(() => assertBoardInvariants(lost, universe)).toThrow(/missing/i);
	});

	test("moveItems inserts at start, middle, and end across containers", () => {
		const base = makeBaseState();
		const universe = new Set(getVisualOrderIds(base));

		// Insert at start (index 0)
		const s0 = moveItems(base, ["p1"], "S", 0);
		assertBoardInvariants(s0, universe);
		expect(s0.rows[0].itemIds).toEqual(["p1", "m1", "m2", "m3", "m4"]);
		expect(s0.poolIds).toEqual(["p2", "p3"]);

		// Insert in middle (index 2)
		const sm = moveItems(base, ["p2"], "S", 2);
		assertBoardInvariants(sm, universe);
		expect(sm.rows[0].itemIds).toEqual(["m1", "m2", "p2", "m3", "m4"]);

		// Insert at end (omitted index)
		const se = moveItems(base, ["p3"], "B");
		assertBoardInvariants(se, universe);
		expect(se.rows[2].itemIds).toEqual(["p3"]);
		expect(se.poolIds).toEqual(["p1", "p2"]);
	});

	test("moveItems within same row forward and backward avoids off-by-1", () => {
		const base = makeBaseState();
		const universe = new Set(getVisualOrderIds(base));

		// Forward: [m1, m2, m3, m4], move m2 to index 2 (after m3, before m4) -> [m1, m3, m2, m4]
		const fwd = moveItems(base, ["m2"], "S", 2);
		assertBoardInvariants(fwd, universe);
		expect(fwd.rows[0].itemIds).toEqual(["m1", "m3", "m2", "m4"]);

		// Forward to end: move m1 to index 3 -> [m2, m3, m4, m1]
		const fwdEnd = moveItems(base, ["m1"], "S", 3);
		assertBoardInvariants(fwdEnd, universe);
		expect(fwdEnd.rows[0].itemIds).toEqual(["m2", "m3", "m4", "m1"]);

		// Backward: move m4 to index 1 -> [m1, m4, m2, m3]
		const bwd = moveItems(base, ["m4"], "S", 1);
		assertBoardInvariants(bwd, universe);
		expect(bwd.rows[0].itemIds).toEqual(["m1", "m4", "m2", "m3"]);

		// No-op returns exact same reference
		const same = moveItems(base, ["m2"], "S", 1);
		expect(same).toBe(base);
	});

	test("moveItems moves a multi-item group from multiple rows & pool contiguously in prior visual order", () => {
		const base = makeBaseState();
		const universe = new Set(getVisualOrderIds(base));

		// Passed in scrambled order: p2 (pool), m6 (A), m2 (S), m4 (S)
		// Prior visual order: m2, m4, m6, p2
		const next = moveItems(base, ["p2", "m6", "m2", "m4"], "S", 1);
		assertBoardInvariants(next, universe);
		// Remaining items in S before/after group: m1, m3; inserted at index 1 in remaining S
		expect(next.rows[0].itemIds).toEqual(["m1", "m2", "m4", "m6", "p2", "m3"]);
		expect(next.rows[1].itemIds).toEqual(["m5"]);
		expect(next.poolIds).toEqual(["p1", "p3"]);
		expect(findItemContainer(next, "m6")).toBe("S");
	});

	test("addRow, updateRow, moveRow, clearRow, and removeRow preserve invariants", () => {
		const base = makeBaseState();
		const universe = new Set(getVisualOrderIds(base));

		const withRow = addRow(
			base,
			{ id: "C", label: "C", colorKey: "emerald", description: "Decent" },
			{ targetRowId: "A", position: "below" },
		);
		assertBoardInvariants(withRow, universe);
		expect(withRow.rows.map((r) => r.id)).toEqual(["S", "A", "C", "B"]);

		const updated = updateRow(withRow, "C", { label: "C+", colorKey: "cyan" });
		expect(updated.rows[2].label).toBe("C+");
		expect(updated.rows[2].colorKey).toBe("cyan");
		expect(updateRow(updated, "C", { label: "C+" })).toBe(updated);

		const movedUp = moveRow(updated, "C", "up");
		expect(movedUp.rows.map((r) => r.id)).toEqual(["S", "C", "A", "B"]);
		expect(moveRow(movedUp, "S", "up")).toBe(movedUp);

		const cleared = clearRow(base, "S");
		assertBoardInvariants(cleared, universe);
		expect(cleared.rows[0].itemIds).toEqual([]);
		expect(cleared.poolIds).toEqual(["p1", "p2", "p3", "m1", "m2", "m3", "m4"]);
		expect(clearRow(cleared, "S")).toBe(cleared);

		const removed = removeRow(base, "A");
		assertBoardInvariants(removed, universe);
		expect(removed.rows.map((r) => r.id)).toEqual(["S", "B"]);
		expect(removed.poolIds).toEqual(["p1", "p2", "p3", "m5", "m6"]);

		// Cannot remove the last remaining row
		const oneRow: BoardState = {
			rows: [base.rows[0]],
			poolIds: base.poolIds,
			excludedIds: base.excludedIds,
		};
		expect(removeRow(oneRow, "S")).toBe(oneRow);
	});
});
