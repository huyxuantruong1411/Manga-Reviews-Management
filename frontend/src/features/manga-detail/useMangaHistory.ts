import { useEffect, useMemo, useState } from "react";
import type { AuditLog } from "./types";

export function useMangaHistory(id: string | undefined, history: AuditLog[]) {
	const [historySearch, setHistorySearch] = useState("");
	const [historyActionFilter, setHistoryActionFilter] = useState<string>("all");
	const [historySortOrder, setHistorySortOrder] = useState<"desc" | "asc">(
		"desc",
	);
	const [historyPage, setHistoryPage] = useState(1);
	const [historyPageSize, setHistoryPageSize] = useState(15);

	const historyActionOptions = useMemo(() => {
		const actions = new Set<string>();
		for (const item of history) {
			if (item.action) actions.add(item.action);
		}
		return Array.from(actions).sort();
	}, [history]);

	const filteredHistory = useMemo(() => {
		const query = historySearch.trim().toLowerCase();
		const filtered = history.filter((log) => {
			if (historyActionFilter !== "all" && log.action !== historyActionFilter) {
				return false;
			}
			if (!query) return true;
			const oldStr = String(log.old_value ?? "").toLowerCase();
			const newStr = String(log.new_value ?? "").toLowerCase();
			return (
				(log.action || "").toLowerCase().includes(query) ||
				(log.field || "").toLowerCase().includes(query) ||
				(log.note || "").toLowerCase().includes(query) ||
				oldStr.includes(query) ||
				newStr.includes(query)
			);
		});
		return [...filtered].sort((a, b) => {
			const timeA = new Date(a.timestamp).getTime() || 0;
			const timeB = new Date(b.timestamp).getTime() || 0;
			return historySortOrder === "desc" ? timeB - timeA : timeA - timeB;
		});
	}, [history, historyActionFilter, historySearch, historySortOrder]);

	useEffect(() => {
		setHistoryPage(1);
	}, [
		id,
		historySearch,
		historyActionFilter,
		historySortOrder,
		historyPageSize,
	]);

	const safeHistoryPage = Math.min(
		historyPage,
		Math.max(1, Math.ceil(filteredHistory.length / historyPageSize)),
	);
	const paginatedHistory = useMemo(
		() =>
			filteredHistory.slice(
				(safeHistoryPage - 1) * historyPageSize,
				safeHistoryPage * historyPageSize,
			),
		[filteredHistory, safeHistoryPage, historyPageSize],
	);

	return {
		historySearch,
		setHistorySearch,
		historyActionFilter,
		setHistoryActionFilter,
		historySortOrder,
		setHistorySortOrder,
		historyPage,
		setHistoryPage,
		historyPageSize,
		setHistoryPageSize,
		historyActionOptions,
		filteredHistory,
		safeHistoryPage,
		paginatedHistory,
	};
}
