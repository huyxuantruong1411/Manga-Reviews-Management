import { startTransition, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import type {
	CohortScope,
	FocusEntityType,
	FocusTarget,
	InsightViewId,
	MinReliability,
} from "@/types/insights";

const VALID_VIEWS = new Set<InsightViewId>([
	"overview",
	"ecosystem",
	"taste",
	"synergy",
	"journey",
	"creators",
	"consensus",
	"quality",
	"actions",
	"explorer",
]);

const VALID_SCOPES = new Set<CohortScope>(["all_library", "completed_only"]);
const VALID_MIN_REL = new Set<MinReliability>(["high", "medium", "low"]);
const VALID_FOCUS_TYPES = new Set<FocusEntityType>([
	"tag",
	"pair",
	"creator",
	"manga",
	"field",
	"aspect",
]);

export function parseFocusToken(raw: string | null): FocusTarget | null {
	if (!raw) return null;
	const sep = raw.indexOf(":");
	if (sep <= 0) return null;
	const type = raw.slice(0, sep) as FocusEntityType;
	const key = raw.slice(sep + 1);
	if (!VALID_FOCUS_TYPES.has(type) || !key) return null;
	return { type, key };
}

export function formatFocusToken(target: FocusTarget): string {
	return `${target.type}:${target.key}`;
}

export interface InsightsUrlState {
	view: InsightViewId;
	scope: CohortScope;
	minRel: MinReliability;
	fdrOnly: boolean;
	focus: FocusTarget | null;
	preset: string | null;
	focusCol: string | null;
	focusVal: string | null;
	release: string | null;
	queue: string | null;
	sub: string | null;
	fieldName: string | null;
}

export function useInsightsUrlState() {
	const [searchParams, setSearchParams] = useSearchParams();

	const state = useMemo<InsightsUrlState>(() => {
		const rawView = (searchParams.get("view") ?? "overview") as InsightViewId;
		const view: InsightViewId = VALID_VIEWS.has(rawView) ? rawView : "overview";

		const rawScope = (searchParams.get("scope") ??
			"all_library") as CohortScope;
		const scope: CohortScope = VALID_SCOPES.has(rawScope)
			? rawScope
			: "all_library";

		const rawRel = (searchParams.get("minRel") ?? "medium") as MinReliability;
		const minRel: MinReliability = VALID_MIN_REL.has(rawRel)
			? rawRel
			: "medium";

		const fdrOnly = searchParams.get("fdrOnly") !== "0";
		const focus = parseFocusToken(searchParams.get("focus"));
		const preset = searchParams.get("preset");
		const focusCol = searchParams.get("focusCol");
		const focusVal = searchParams.get("focusVal");
		const release = searchParams.get("release");
		const queue = searchParams.get("queue");
		const sub = searchParams.get("sub");
		const fieldName = searchParams.get("field");

		return {
			view,
			scope,
			minRel,
			fdrOnly,
			focus,
			preset,
			focusCol,
			focusVal,
			release,
			queue,
			sub,
			fieldName,
		};
	}, [searchParams]);

	const patchParams = useCallback(
		(updates: Record<string, string | null | undefined>, replace = false) => {
			startTransition(() => {
				setSearchParams(
					(prev) => {
						const next = new URLSearchParams(prev);
						for (const [k, v] of Object.entries(updates)) {
							if (v === null || v === undefined || v === "") {
								next.delete(k);
							} else {
								next.set(k, v);
							}
						}
						return next;
					},
					{ replace },
				);
			});
		},
		[setSearchParams],
	);

	const setView = useCallback(
		(
			view: InsightViewId,
			opts?: {
				focusToken?: string | null;
				preset?: string | null;
				focusCol?: string | null;
				focusVal?: string | null;
				queue?: string | null;
				sub?: string | null;
				fieldName?: string | null;
			},
		) => {
			patchParams({
				view,
				focus: opts?.focusToken ?? null,
				preset: view === "explorer" ? (opts?.preset ?? null) : null,
				focusCol: view === "explorer" ? (opts?.focusCol ?? null) : null,
				focusVal: view === "explorer" ? (opts?.focusVal ?? null) : null,
				queue: view === "actions" ? (opts?.queue ?? null) : null,
				sub: view === "actions" ? (opts?.sub ?? null) : null,
				field: view === "quality" ? (opts?.fieldName ?? null) : null,
			});
		},
		[patchParams],
	);

	const setFocus = useCallback(
		(target: FocusTarget | null) => {
			patchParams({ focus: target ? formatFocusToken(target) : null });
		},
		[patchParams],
	);

	const setScope = useCallback(
		(scope: CohortScope) => patchParams({ scope }),
		[patchParams],
	);

	const setMinRel = useCallback(
		(minRel: MinReliability) => patchParams({ minRel }),
		[patchParams],
	);

	const setFdrOnly = useCallback(
		(fdrOnly: boolean) => patchParams({ fdrOnly: fdrOnly ? "1" : "0" }),
		[patchParams],
	);

	const setPreset = useCallback(
		(preset: string) =>
			patchParams({
				view: "explorer",
				preset,
				focusCol: null,
				focusVal: null,
			}),
		[patchParams],
	);

	const setRelease = useCallback(
		(releaseId: string | null) => patchParams({ release: releaseId }),
		[patchParams],
	);

	return {
		state,
		setView,
		setFocus,
		setScope,
		setMinRel,
		setFdrOnly,
		setPreset,
		setRelease,
		patchParams,
	};
}
