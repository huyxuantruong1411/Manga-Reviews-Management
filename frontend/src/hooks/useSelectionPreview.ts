import { useCallback, useEffect, useRef, useState } from "react";
import { semanticApi } from "@/api/semantic";
import type {
	SelectionPreviewResponse,
	SelectionSpecV1,
} from "@/types/semantic";

interface UseSelectionPreviewResult {
	preview: SelectionPreviewResponse | null;
	isLoading: boolean;
	error: string | null;
	refetch: () => void;
}

export function useSelectionPreview(
	spec: SelectionSpecV1,
	debounceMs = 250,
): UseSelectionPreviewResult {
	const [preview, setPreview] = useState<SelectionPreviewResponse | null>(null);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const reqIdRef = useRef(0);

	const specKey = JSON.stringify(spec);

	const runPreview = useCallback((key: string, delay: number) => {
		const parsed = JSON.parse(key) as SelectionSpecV1;
		if (parsed.includes.length === 0) {
			reqIdRef.current += 1;
			setPreview(null);
			setIsLoading(false);
			setError(null);
			return () => {};
		}

		const currentReqId = ++reqIdRef.current;
		setIsLoading(true);
		setError(null);

		const timer = setTimeout(() => {
			semanticApi
				.previewSelection({ spec: parsed })
				.then((res) => {
					if (reqIdRef.current !== currentReqId) return;
					setPreview(res);
				})
				.catch((err) => {
					if (reqIdRef.current !== currentReqId) return;
					setError(
						err instanceof Error
							? err.message
							: "Không thể xem trước lựa chọn trang.",
					);
				})
				.finally(() => {
					if (reqIdRef.current === currentReqId) {
						setIsLoading(false);
					}
				});
		}, delay);

		return () => {
			clearTimeout(timer);
		};
	}, []);

	const refetch = useCallback(() => {
		runPreview(specKey, 0);
	}, [runPreview, specKey]);

	useEffect(() => {
		return runPreview(specKey, debounceMs);
	}, [runPreview, specKey, debounceMs]);

	return { preview, isLoading, error, refetch };
}
