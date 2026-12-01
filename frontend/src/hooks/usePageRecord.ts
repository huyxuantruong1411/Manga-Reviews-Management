import { useQuery } from "@tanstack/react-query";
import { semanticApi } from "@/api/semantic";
import type { CoordMode } from "@/types/semantic";

export function useExtractedPages(params: {
	manga_id?: string;
	stage_key?: string;
	is_stale?: boolean;
	limit?: number;
}) {
	return useQuery({
		queryKey: ["semantic", "extracted-pages", params],
		queryFn: () => semanticApi.listExtractedPages(params),
	});
}

export function usePageRecord(pageUid: string | null, coords: CoordMode) {
	return useQuery({
		queryKey: ["semantic", "page-record", pageUid, coords],
		queryFn: () => {
			if (!pageUid) throw new Error("Missing pageUid");
			return semanticApi.getPageRecord(pageUid, {
				include_payload: true,
				coords,
			});
		},
		enabled: Boolean(pageUid),
	});
}
