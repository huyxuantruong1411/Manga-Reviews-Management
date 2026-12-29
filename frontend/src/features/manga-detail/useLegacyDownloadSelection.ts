import { useState } from "react";
import client from "../../api/client";
import type { AlertType } from "../../hooks/useAlert";
import { parseChapterNum, sanitizeDownloadPath } from "./downloadChapterUtils";
import type { Manga } from "./types";

interface UseLegacyDownloadSelectionOptions {
	manga: Manga | null;
	// biome-ignore lint/suspicious/noExplicitAny: legacy chapter DTO
	chapters: any[];
	// biome-ignore lint/suspicious/noExplicitAny: legacy chapter DTO
	displayedChapters: any[];
	// biome-ignore lint/suspicious/noExplicitAny: legacy storage DTO
	storageChapterMap: Map<string, any>;
	selectedLang: string;
	selectedGroups: string[];
	// biome-ignore lint/suspicious/noExplicitAny: legacy group DTO
	uniqueGroups: any[];
	setSelectedGroups: React.Dispatch<React.SetStateAction<string[]>>;
	selectedChapters: string[];
	setSelectedChapters: React.Dispatch<React.SetStateAction<string[]>>;
	setExistingStorageChapters: React.Dispatch<React.SetStateAction<any[]>>;
	setStorageChaptersCount: React.Dispatch<React.SetStateAction<number>>;
	customPath: string;
	setCustomPath: React.Dispatch<React.SetStateAction<string>>;
	setCleaningLatest: React.Dispatch<React.SetStateAction<boolean>>;
	showAlert: (opts: {
		title: string;
		message: string;
		type?: AlertType;
	}) => void;
}

export function useLegacyDownloadSelection({
	manga,
	chapters,
	displayedChapters,
	storageChapterMap,
	selectedLang,
	selectedGroups: _selectedGroups,
	uniqueGroups,
	setSelectedGroups,
	selectedChapters,
	setSelectedChapters,
	setExistingStorageChapters,
	setStorageChaptersCount,
	customPath,
	setCustomPath,
	setCleaningLatest,
	showAlert,
}: UseLegacyDownloadSelectionOptions) {
	const handleToggleGroup = (groupId: string) => {
		setSelectedGroups((prev) => {
			if (prev.includes("all")) {
				return [groupId];
			}
			if (prev.includes(groupId)) {
				const next = prev.filter((id) => id !== groupId);
				return next.length === 0 ? ["all"] : next;
			} else {
				const next = [...prev, groupId];
				if (uniqueGroups.length > 0 && next.length === uniqueGroups.length) {
					return ["all"];
				}
				return next;
			}
		});
	};

	const handleSelectAllGroups = () => {
		setSelectedGroups(["all"]);
	};

	const handleAutoDeduplicate = () => {
		const groupCounts = new Map<string, number>();
		chapters.forEach((c: any) => {
			const gid = c.group_id || "no-group";
			groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
		});

		const chapMap = new Map<string, any[]>();
		displayedChapters.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			if (!chapMap.has(key)) chapMap.set(key, []);
			chapMap.get(key)!.push(c);
		});

		const chosenIds: string[] = [];
		chapMap.forEach((variants) => {
			if (variants.length === 1) {
				chosenIds.push(variants[0].id);
			} else {
				const sorted = [...variants].sort((a: any, b: any) => {
					const countA = groupCounts.get(a.group_id || "no-group") || 0;
					const countB = groupCounts.get(b.group_id || "no-group") || 0;
					if (countB !== countA) return countB - countA;
					if (Boolean(b.title) !== Boolean(a.title)) return b.title ? 1 : -1;
					if (Boolean(b.volume) !== Boolean(a.volume)) return b.volume ? 1 : -1;
					return 0;
				});
				chosenIds.push(sorted[0].id);
			}
		});

		setSelectedChapters(chosenIds);
		showAlert({
			title: "Tự động chọn lọc thành công",
			message: `Đã chọn ${chosenIds.length} chương độc nhất từ ${uniqueGroups.length} nhóm dịch. Đã loại bỏ ${displayedChapters.length - chosenIds.length} bản dịch trùng lặp.`,
			type: "success",
		});
	};

	const handleDeduplicateCurrentSelection = () => {
		const groupCounts = new Map<string, number>();
		chapters.forEach((c: any) => {
			const gid = c.group_id || "no-group";
			groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
		});

		const selectedList = chapters.filter((c: any) =>
			selectedChapters.includes(c.id),
		);
		const chapMap = new Map<string, any[]>();
		selectedList.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			if (!chapMap.has(key)) chapMap.set(key, []);
			chapMap.get(key)!.push(c);
		});

		const deduplicatedIds: string[] = [];
		chapMap.forEach((variants) => {
			if (variants.length === 1) {
				deduplicatedIds.push(variants[0].id);
			} else {
				const sorted = [...variants].sort((a: any, b: any) => {
					const countA = groupCounts.get(a.group_id || "no-group") || 0;
					const countB = groupCounts.get(b.group_id || "no-group") || 0;
					if (countB !== countA) return countB - countA;
					if (Boolean(b.title) !== Boolean(a.title)) return b.title ? 1 : -1;
					if (Boolean(b.volume) !== Boolean(a.volume)) return b.volume ? 1 : -1;
					return 0;
				});
				deduplicatedIds.push(sorted[0].id);
			}
		});

		setSelectedChapters(deduplicatedIds);
		showAlert({
			title: "Đã lọc bỏ trùng lặp",
			message: `Đã giữ lại ${deduplicatedIds.length} chương độc nhất trong danh sách bạn đã chọn.`,
			type: "success",
		});
	};

	const handleSelectMissingChapters = () => {
		const missingList = displayedChapters.filter((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			return !storageChapterMap.has(key);
		});

		if (missingList.length === 0) {
			showAlert({
				title: "Đã đủ các chương",
				message: "Toàn bộ các chương của bộ truyện này đã được tải về lưu trữ!",
				type: "info",
			});
			return;
		}

		// Auto deduplicate among missing chapters so we select 1 best version for each missing chapter
		const groupCounts = new Map<string, number>();
		chapters.forEach((c: any) => {
			const gid = c.group_id || "no-group";
			groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
		});

		const chapMap = new Map<string, any[]>();
		missingList.forEach((c: any) => {
			const key = String(c.chapter ?? "")
				.trim()
				.toLowerCase();
			if (!chapMap.has(key)) chapMap.set(key, []);
			chapMap.get(key)!.push(c);
		});

		const chosenIds: string[] = [];
		chapMap.forEach((variants) => {
			if (variants.length === 1) {
				chosenIds.push(variants[0].id);
			} else {
				const sorted = [...variants].sort((a: any, b: any) => {
					const countA = groupCounts.get(a.group_id || "no-group") || 0;
					const countB = groupCounts.get(b.group_id || "no-group") || 0;
					if (countB !== countA) return countB - countA;
					if (Boolean(b.title) !== Boolean(a.title)) return b.title ? 1 : -1;
					if (Boolean(b.volume) !== Boolean(a.volume)) return b.volume ? 1 : -1;
					return 0;
				});
				chosenIds.push(sorted[0].id);
			}
		});

		setSelectedChapters(chosenIds);
		showAlert({
			title: "Đã chọn các chap còn thiếu",
			message: `Đã tự động chọn ${chosenIds.length} chương còn thiếu trong kho lưu trữ (đã loại bỏ trùng lặp).`,
			type: "success",
		});
	};

	const handleCleanupAndRedownloadFromLatest = async () => {
		if (!manga?._id) return;
		try {
			setCleaningLatest(true);
			const res = await client.post(
				`/api/manga/${manga._id}/cleanup-latest-chapter`,
				null,
				{
					params: { lang: selectedLang },
				},
			);
			const deleted = res.data?.deleted_chapter;

			// Refresh existing storage chapters
			const storageRes = await client.get(`/api/manga/${manga._id}/chapters`);
			const updatedStorage = storageRes.data?.chapters || [];
			setExistingStorageChapters(updatedStorage);
			setStorageChaptersCount(updatedStorage.length);

			if (deleted) {
				const deletedNum = parseChapterNum(deleted.chapter_number);
				// Find all displayed chapters with numeric >= deletedNum
				const eligible = displayedChapters.filter(
					(c: any) => parseChapterNum(c.chapter) >= deletedNum,
				);

				// Deduplicate eligible chapters
				const groupCounts = new Map<string, number>();
				chapters.forEach((c: any) => {
					const gid = c.group_id || "no-group";
					groupCounts.set(gid, (groupCounts.get(gid) || 0) + 1);
				});

				const chapMap = new Map<string, any[]>();
				eligible.forEach((c: any) => {
					const key = String(c.chapter ?? "")
						.trim()
						.toLowerCase();
					if (!chapMap.has(key)) chapMap.set(key, []);
					chapMap.get(key)!.push(c);
				});

				const chosenIds: string[] = [];
				chapMap.forEach((variants) => {
					if (variants.length === 1) {
						chosenIds.push(variants[0].id);
					} else {
						const sorted = [...variants].sort((a: any, b: any) => {
							const countA = groupCounts.get(a.group_id || "no-group") || 0;
							const countB = groupCounts.get(b.group_id || "no-group") || 0;
							if (countB !== countA) return countB - countA;
							if (Boolean(b.title) !== Boolean(a.title))
								return b.title ? 1 : -1;
							if (Boolean(b.volume) !== Boolean(a.volume))
								return b.volume ? 1 : -1;
							return 0;
						});
						chosenIds.push(sorted[0].id);
					}
				});

				setSelectedChapters(chosenIds);
				showAlert({
					title: "Đã dọn dẹp chap gần nhất",
					message: `Đã xóa Chap ${deleted.chapter_number} (bị dở dang) và tự động chọn ${chosenIds.length} chương từ Chap ${deleted.chapter_number} đến cuối để tải lại hoàn chỉnh.`,
					type: "success",
				});
			} else {
				showAlert({
					title: "Không có chap nào để xóa",
					message: "Chưa có chương nào được lưu trữ cho bộ truyện này.",
					type: "info",
				});
			}
		} catch (err: any) {
			console.error("Cleanup failed:", err);
			showAlert({
				title: "Thao tác thất bại",
				message:
					err.response?.data?.detail || "Không thể dọn dẹp chap gần nhất.",
				type: "error",
			});
		} finally {
			setCleaningLatest(false);
		}
	};
	const handlePathChange = (val: string) => {
		setCustomPath(sanitizeDownloadPath(val));
	};

	const [isTitleModalOpen, setIsTitleModalOpen] = useState(false);

	const getTitleOptions = () => {
		if (!manga) return [];
		const options = [
			{
				title: manga.title,
				lang: manga.original_language || "en",
				label: manga.title,
				value: manga.title,
			},
		];
		if (manga.alt_titles && manga.alt_titles.length > 0) {
			manga.alt_titles.forEach((alt: string) => {
				if (alt.includes("|")) {
					const parts = alt.split("|");
					const lang = parts[0];
					const val = parts.slice(1).join("|");
					if (!options.some((opt) => opt.value === val)) {
						options.push({
							title: val,
							lang: lang,
							label: `${val} (${lang.toUpperCase()})`,
							value: val,
						});
					}
				} else {
					if (!options.some((opt) => opt.value === alt)) {
						options.push({
							title: alt,
							lang: "en",
							label: alt,
							value: alt,
						});
					}
				}
			});
		}
		return options;
	};

	const appendCleanedTitle = (titleStr: string) => {
		const cleanedTitle = titleStr
			.replace(/[\\/:*?"<>|]/g, "")
			.replace(/\s+/g, " ")
			.trim();
		if (!cleanedTitle) return;

		let newPath = customPath.trim();
		if (newPath) {
			const separator = newPath.includes("\\") ? "\\" : "/";
			if (newPath.endsWith("/") || newPath.endsWith("\\")) {
				newPath = `${newPath}${cleanedTitle}`;
			} else {
				newPath = `${newPath}${separator}${cleanedTitle}`;
			}
		} else {
			newPath = cleanedTitle;
		}
		handlePathChange(newPath);
		setVerifyResult(null);
	};
	const [downloading, setDownloading] = useState(false);
	const [loadingChapters, setLoadingChapters] = useState(false);
	const [isOverwriteConfirmOpen, setIsOverwriteConfirmOpen] = useState(false);
	const [overwriteWarningMsg, setOverwriteWarningMsg] = useState("");

	// Path validation states
	const [verifyResult, setVerifyResult] = useState<{
		exists: boolean;
		writable: boolean;
		message: string;
	} | null>(null);
	const [verifying, setVerifying] = useState(false);

	const handleVerifyPath = async () => {
		if (!customPath.trim()) return;
		setVerifying(true);
		setVerifyResult(null);
		try {
			const res = await client.post("/api/downloads/verify-path", {
				path: customPath.trim(),
			});
			setVerifyResult(res.data);
		} catch (err: any) {
			const errMsg =
				err.response?.data?.detail || "Không thể xác thực đường dẫn.";
			setVerifyResult({
				exists: false,
				writable: false,
				message: errMsg,
			});
		} finally {
			setVerifying(false);
		}
	};

	return {
		handleToggleGroup,
		handleSelectAllGroups,
		handleAutoDeduplicate,
		handleDeduplicateCurrentSelection,
		handleSelectMissingChapters,
		handleCleanupAndRedownloadFromLatest,
		handlePathChange,
		isTitleModalOpen,
		setIsTitleModalOpen,
		getTitleOptions,
		appendCleanedTitle,
		downloading,
		setDownloading,
		loadingChapters,
		setLoadingChapters,
		isOverwriteConfirmOpen,
		setIsOverwriteConfirmOpen,
		overwriteWarningMsg,
		setOverwriteWarningMsg,
		verifyResult,
		setVerifyResult,
		verifying,
		handleVerifyPath,
	};
}
