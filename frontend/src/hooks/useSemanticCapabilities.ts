import { useQuery } from "@tanstack/react-query";
import { semanticApi } from "@/api/semantic";

export function useSemanticCapabilities() {
	return useQuery({
		queryKey: ["semantic", "capabilities"],
		queryFn: semanticApi.getCapabilities,
		staleTime: 30_000,
	});
}
