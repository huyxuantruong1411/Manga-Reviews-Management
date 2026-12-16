import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { semanticApi } from "@/api/semantic";
import type { SemanticJobDTO, SemanticJobEvent } from "@/types/semantic";

const TERMINAL_STATES = new Set([
	"completed",
	"partial",
	"failed",
	"cancelled",
	"failed_precondition",
]);

export function useSemanticJob(jobId: string | null) {
	const queryClient = useQueryClient();
	const [events, setEvents] = useState<SemanticJobEvent[]>([]);
	const [sseFallback, setSseFallback] = useState(false);

	const jobQuery = useQuery<SemanticJobDTO>({
		queryKey: ["semantic", "job", jobId],
		queryFn: () => {
			if (!jobId) throw new Error("Missing jobId");
			return semanticApi.getJob(jobId);
		},
		enabled: Boolean(jobId),
		refetchInterval: (query) => {
			const st = query.state.data?.state;
			if (!st || TERMINAL_STATES.has(st)) return false;
			return sseFallback ? 2500 : 8000;
		},
	});

	const jobState = jobQuery.data?.state;

	useEffect(() => {
		setEvents([]);
		setSseFallback(false);
		if (
			!jobId ||
			(jobState && TERMINAL_STATES.has(jobState)) ||
			typeof EventSource === "undefined"
		) {
			return;
		}

		const url = `/api/semantic/jobs/${encodeURIComponent(jobId)}/events`;
		let es: EventSource | null = null;
		try {
			es = new EventSource(url);
		} catch {
			setSseFallback(true);
			return;
		}

		const pushEvent = (raw: MessageEvent) => {
			try {
				const parsed = JSON.parse(raw.data) as SemanticJobEvent;
				setEvents((prev) => [parsed, ...prev].slice(0, 40));
				void queryClient.invalidateQueries({
					queryKey: ["semantic", "job", jobId],
				});
				void queryClient.invalidateQueries({ queryKey: ["semantic", "jobs"] });
			} catch {
				// Ignore non-JSON heartbeat comments
			}
		};

		es.onmessage = pushEvent;
		es.addEventListener("progress", pushEvent as EventListener);
		es.addEventListener("state", pushEvent as EventListener);
		es.addEventListener("warning", pushEvent as EventListener);
		es.onerror = () => {
			setSseFallback(true);
			es?.close();
		};

		return () => {
			es?.close();
		};
	}, [jobId, jobState, queryClient]);

	return {
		job: jobQuery.data ?? null,
		isLoading: jobQuery.isLoading,
		isError: jobQuery.isError,
		refetch: jobQuery.refetch,
		events,
		sseFallback,
	};
}
