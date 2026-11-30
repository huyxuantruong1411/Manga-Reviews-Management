import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { semanticApi } from "@/api/semantic";
import type { SelectionSpecV1 } from "@/types/semantic";

export function usePageSets() {
	const queryClient = useQueryClient();

	const listQuery = useQuery({
		queryKey: ["semantic", "page-sets"],
		queryFn: semanticApi.listPageSets,
	});

	const invalidate = () => {
		void queryClient.invalidateQueries({ queryKey: ["semantic", "page-sets"] });
	};

	const createMutation = useMutation({
		mutationFn: (body: {
			name: string;
			description?: string;
			kind?: "static" | "dynamic";
			spec?: SelectionSpecV1 | null;
			page_uids?: string[] | null;
			freeze?: boolean;
			tags?: string[];
		}) => semanticApi.createPageSet(body),
		onSuccess: invalidate,
	});

	const updateMutation = useMutation({
		mutationFn: ({
			setId,
			body,
		}: {
			setId: string;
			body: {
				name?: string;
				description?: string;
				add_page_uids?: string[];
				remove_page_uids?: string[];
			};
		}) => semanticApi.updatePageSet(setId, body),
		onSuccess: invalidate,
	});

	const freezeMutation = useMutation({
		mutationFn: (setId: string) => semanticApi.freezePageSet(setId),
		onSuccess: invalidate,
	});

	const duplicateMutation = useMutation({
		mutationFn: ({ setId, name }: { setId: string; name?: string }) =>
			semanticApi.duplicatePageSet(setId, name),
		onSuccess: invalidate,
	});

	const combineMutation = useMutation({
		mutationFn: ({
			setId,
			op,
			other_set_id,
			name,
		}: {
			setId: string;
			op: "union" | "intersect" | "diff";
			other_set_id: string;
			name: string;
		}) => semanticApi.combinePageSets(setId, { op, other_set_id, name }),
		onSuccess: invalidate,
	});

	const deleteMutation = useMutation({
		mutationFn: (setId: string) => semanticApi.deletePageSet(setId),
		onSuccess: invalidate,
	});

	return {
		pageSets: listQuery.data ?? [],
		isLoading: listQuery.isLoading,
		isError: listQuery.isError,
		refetch: listQuery.refetch,
		createPageSet: createMutation,
		updatePageSet: updateMutation,
		freezePageSet: freezeMutation,
		duplicatePageSet: duplicateMutation,
		combinePageSets: combineMutation,
		deletePageSet: deleteMutation,
	};
}
