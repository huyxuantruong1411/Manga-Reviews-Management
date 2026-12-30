import client from "@/api/client";
import type { TierColorKey } from "@/types/tierlist";

export interface ProtoCardItem {
	id: string;
	title: string;
	coverUrl: string;
	contentRating: string;
	tagIds: string[];
	coverCensored: boolean;
	personalRating: number | null;
	year: string | null;
}

export interface ProtoRowConfig {
	id: string;
	label: string;
	colorKey: TierColorKey;
}

export const PROTO_ROWS: ProtoRowConfig[] = [
	{ id: "S", label: "S", colorKey: "crimson" },
	{ id: "A", label: "A", colorKey: "amber" },
	{ id: "B", label: "B", colorKey: "gold" },
	{ id: "C", label: "C", colorKey: "emerald" },
];

export const PROTO_POOL_ID = "pool";

export type ProtoContainers = Record<string, string[]>;

const SYNTH_PALETTES: ReadonlyArray<readonly [string, string, string]> = [
	["#1e293b", "#f43f5e", "#fde68a"],
	["#0f172a", "#38bdf8", "#e0f2fe"],
	["#1c1917", "#f97316", "#ffedd5"],
	["#1e1b4b", "#a78bfa", "#ede9fe"],
	["#064e3b", "#34d399", "#d1fae5"],
	["#4c0519", "#fb7185", "#ffe4e6"],
	["#3f3f46", "#fbbf24", "#fef3c7"],
	["#172554", "#60a5fa", "#dbeafe"],
];

export function makeSyntheticCoverUrl(index: number, title: string): string {
	const [bg, accent, text] = SYNTH_PALETTES[index % SYNTH_PALETTES.length];
	const label = title.slice(0, 14).replace(/[<>&"']/g, "");
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="240" viewBox="0 0 160 240"><rect width="160" height="240" fill="${bg}"/><circle cx="130" cy="48" r="56" fill="${accent}" opacity="0.28"/><rect x="14" y="16" width="132" height="208" rx="10" fill="none" stroke="${accent}" stroke-width="2" opacity="0.7"/><text x="80" y="114" text-anchor="middle" fill="${text}" font-family="sans-serif" font-size="38" font-weight="800">#${index + 1}</text><text x="80" y="156" text-anchor="middle" fill="${text}" font-family="sans-serif" font-size="13" font-weight="600" opacity="0.92">${label}</text></svg>`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function buildProtoContainers(items: ProtoCardItem[]): ProtoContainers {
	const sIds = items.slice(0, 24).map((i) => i.id);
	const aIds = items.slice(24, 48).map((i) => i.id);
	const bIds = items.slice(48, 60).map((i) => i.id);
	const poolIds = items.slice(60).map((i) => i.id);
	return {
		S: sIds,
		A: aIds,
		B: bIds,
		C: [],
		[PROTO_POOL_ID]: poolIds,
	};
}

export function buildSyntheticItems(count: number): ProtoCardItem[] {
	return Array.from({ length: count }, (_, idx) => {
		const num = String(idx + 1).padStart(3, "0");
		const title = `Manga ${num}`;
		return {
			id: `proto-${num}`,
			title,
			coverUrl: makeSyntheticCoverUrl(idx, title),
			contentRating: "safe",
			tagIds: [],
			coverCensored: false,
			personalRating: Math.round(((idx % 10) + 5) * 5) / 10,
			year: String(2005 + (idx % 22)),
		};
	});
}

export async function loadProtoItems(targetCount: number): Promise<{
	items: ProtoCardItem[];
	realCount: number;
}> {
	let realItems: ProtoCardItem[] = [];
	try {
		const res = await client.get<{
			items?: Array<{
				_id?: string;
				id?: string;
				title?: string;
				cover_url?: string | null;
				content_rating?: string | null;
				tag_ids?: string[];
				cover_censored?: boolean;
				personal_rating?: number | null;
				year?: string | null;
			}>;
		}>("/api/manga", { params: { limit: targetCount } });
		const raw = Array.isArray(res.data?.items) ? res.data.items : [];
		realItems = raw.slice(0, targetCount).map((m, idx) => {
			const id = String(m._id || m.id || `real-${idx}`);
			const title = m.title || `Manga ${idx + 1}`;
			return {
				id,
				title,
				coverUrl: m.cover_url || makeSyntheticCoverUrl(idx, title),
				contentRating: m.content_rating || "safe",
				tagIds: Array.isArray(m.tag_ids) ? m.tag_ids : [],
				coverCensored: Boolean(m.cover_censored),
				personalRating:
					typeof m.personal_rating === "number" ? m.personal_rating : null,
				year: m.year ?? null,
			};
		});
	} catch {
		realItems = [];
	}

	const usedIds = new Set(realItems.map((i) => i.id));
	const padded = [...realItems];
	let synthIdx = 0;
	while (padded.length < targetCount) {
		const num = String(synthIdx + 1).padStart(3, "0");
		const candidateId = `synth-${num}`;
		synthIdx += 1;
		if (usedIds.has(candidateId)) continue;
		const title = `Sample ${num}`;
		padded.push({
			id: candidateId,
			title,
			coverUrl: makeSyntheticCoverUrl(padded.length, title),
			contentRating: "safe",
			tagIds: [],
			coverCensored: false,
			personalRating: Math.round(((padded.length % 10) + 5) * 5) / 10,
			year: String(2005 + (padded.length % 22)),
		});
		usedIds.add(candidateId);
	}
	return { items: padded, realCount: realItems.length };
}

export function getVisualOrder(containers: ProtoContainers): string[] {
	const order: string[] = [];
	for (const row of PROTO_ROWS) {
		const list = containers[row.id];
		if (list) order.push(...list);
	}
	const pool = containers[PROTO_POOL_ID];
	if (pool) order.push(...pool);
	return order;
}

export function findContainerId(
	containers: ProtoContainers,
	itemId: string,
): string | null {
	for (const row of PROTO_ROWS) {
		if (containers[row.id]?.includes(itemId)) return row.id;
	}
	if (containers[PROTO_POOL_ID]?.includes(itemId)) return PROTO_POOL_ID;
	return null;
}

export function areContainersEqual(
	a: ProtoContainers,
	b: ProtoContainers,
): boolean {
	const keys = [...PROTO_ROWS.map((r) => r.id), PROTO_POOL_ID];
	for (const k of keys) {
		const la = a[k] ?? [];
		const lb = b[k] ?? [];
		if (la.length !== lb.length) return false;
		for (let i = 0; i < la.length; i += 1) {
			if (la[i] !== lb[i]) return false;
		}
	}
	return true;
}

export function collapseGroupAtAnchor(
	preview: ProtoContainers,
	snapshot: ProtoContainers,
	anchorId: string,
	groupIds: string[],
): ProtoContainers {
	if (groupIds.length <= 1) return preview;
	const targetContainer = findContainerId(preview, anchorId);
	if (!targetContainer) return preview;

	const visualOrder = getVisualOrder(snapshot);
	const groupSet = new Set(groupIds);
	const orderedGroup = visualOrder.filter((id) => groupSet.has(id));
	if (orderedGroup.length <= 1) return preview;

	const previewTarget = preview[targetContainer] ?? [];
	const anchorIndexInPreview = previewTarget.indexOf(anchorId);
	const targetWithoutGroup = previewTarget.filter((id) => !groupSet.has(id));
	let insertAt = 0;
	for (let i = 0; i < anchorIndexInPreview; i += 1) {
		if (!groupSet.has(previewTarget[i])) {
			insertAt += 1;
		}
	}

	const next: ProtoContainers = {};
	const keys = [...PROTO_ROWS.map((r) => r.id), PROTO_POOL_ID];
	for (const k of keys) {
		if (k === targetContainer) {
			next[k] = [
				...targetWithoutGroup.slice(0, insertAt),
				...orderedGroup,
				...targetWithoutGroup.slice(insertAt),
			];
		} else {
			next[k] = (preview[k] ?? []).filter((id) => !groupSet.has(id));
		}
	}
	return next;
}
