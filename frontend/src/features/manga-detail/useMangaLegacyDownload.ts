import { useState } from "react";
import client from "../../api/client";
import type { AlertType } from "../../hooks/useAlert";
import {
	fetchMangadexChaptersClientSide,
	fetchMangadexLanguagesClientSide,
} from "../../services/mangadexClientFallback";
import type { Manga } from "./types";
import { useLegacyChapterMetrics } from "./useLegacyChapterMetrics";
import { useLegacyDownloadSelection } from "./useLegacyDownloadSelection";

interface UseMangaLegacyDownloadOptions {
	manga: Manga | null;
	setManga: React.Dispatch<React.SetStateAction<Manga | null>>;
	setIsSourceDownloadOpen: (open: boolean) => void;
	setStorageChaptersCount: React.Dispatch<React.SetStateAction<number>>;
	registerNewTask: (taskId: string) => void;
	showAlert: (opts: {
		title: string;
		message: string;
		type?: AlertType;
	}) => void;
	showToast: (message: string, type?: AlertType) => void;
}

export function useMangaLegacyDownload({
	manga,
	setIsSourceDownloadOpen,
	setStorageChaptersCount,
	registerNewTask,
	showAlert,
}: UseMangaLegacyDownloadOptions) {
	const [isDownloadOpen, setIsDownloadOpen] = useState(false);
	const [saveToDisk, setSaveToDisk] = useState(false);
	const [languages, setLanguages] = useState<string[]>([]);
	const [selectedLang, setSelectedLang] = useState("en");
	const [chapters, setChapters] = useState<any[]>([]);
	const [selectedGroups, setSelectedGroups] = useState<string[]>(["all"]);
	const [onlyShowDuplicates, setOnlyShowDuplicates] = useState(false);
	const [onlyShowMissing, setOnlyShowMissing] = useState(false);
	const [selectedChapters, setSelectedChapters] = useState<string[]>([]);
	const [customPath, setCustomPath] = useState("");
	const [chapterSearch, setChapterSearch] = useState("");
	const [existingStorageChapters, setExistingStorageChapters] = useState<any[]>(
		[],
	);
	const [loadingStorageChapters, setLoadingStorageChapters] = useState(false);
	const [cleaningLatest, setCleaningLatest] = useState(false);

	// Reader & Storage States
	const [lastReadProgress, setLastReadProgress] = useState<any>(null);

	const metrics = useLegacyChapterMetrics({
		chapters,
		existingStorageChapters,
		selectedLang,
		selectedGroups,
		onlyShowDuplicates,
		onlyShowMissing,
		chapterSearch,
		selectedChapters,
	});
	const {
		uniqueGroups,
		displayedChapters,
		storageChapterMap,
		filteredChapters,
	} = metrics;

	const selection = useLegacyDownloadSelection({
		manga,
		chapters,
		displayedChapters,
		storageChapterMap,
		selectedLang,
		selectedGroups,
		setSelectedGroups,
		selectedChapters,
		setSelectedChapters,
		uniqueGroups,
		setExistingStorageChapters,
		setStorageChaptersCount,
		customPath,
		setCustomPath,
		setCleaningLatest,
		showAlert,
	});
	const {
		setDownloading,
		setLoadingChapters,
		setOverwriteWarningMsg,
		setIsOverwriteConfirmOpen,
		setVerifyResult,
	} = selection;

	const openDownloadModal = async () => {
		setIsSourceDownloadOpen(true);
		if (!manga?.mangadex_id) return;
		setCustomPath("");
		setVerifyResult(null);
		setChapterSearch("");
		setChapters([]);
		setSelectedChapters([]);
		setSelectedGroups(["all"]);
		setOnlyShowDuplicates(false);
		setOnlyShowMissing(false);
		setExistingStorageChapters([]);

		try {
			setLoadingChapters(true);
			setLoadingStorageChapters(true);

			// Fetch existing storage chapters for this manga concurrently
			client
				.get(`/api/manga/${manga._id}/chapters`)
				.then((sRes) => {
					setExistingStorageChapters(sRes.data?.chapters || []);
				})
				.catch((e) => {
					console.error("Failed to fetch storage chapters:", e);
				})
				.finally(() => {
					setLoadingStorageChapters(false);
				});

			// Fetch default download path
			try {
				const pathRes = await client.get("/api/downloads/base-path");
				setCustomPath(pathRes.data.base_path || "");
			} catch (pathErr) {
				console.error("Failed to load default download path:", pathErr);
			}

			// Fetch available languages
			const currentMangadexId = manga.mangadex_id;
			let langData: string[] = [];
			try {
				const langRes = await client.get(
					`/api/mangadex/manga/${currentMangadexId}/languages`,
				);
				langData = langRes.data || [];
			} catch (langErr) {
				console.warn(
					"Backend languages fetch failed, attempting client fallback:",
					langErr,
				);
				try {
					langData = await fetchMangadexLanguagesClientSide(currentMangadexId);
				} catch {
					langData = ["en"];
				}
			}
			setLanguages(langData);

			// Set English default if available
			const defaultLang = langData.includes("en") ? "en" : langData[0] || "en";
			setSelectedLang(defaultLang);
			await fetchChapters(defaultLang, currentMangadexId);
		} catch (err) {
			console.error("Failed to load languages:", err);
		} finally {
			setLoadingChapters(false);
		}
	};

	const fetchChapters = async (lang: string, targetMangadexId?: string) => {
		const mdId = targetMangadexId || manga?.mangadex_id;
		if (!mdId) return;
		try {
			setLoadingChapters(true);
			let fetchedChapters: any[] = [];
			try {
				const res = await client.get(`/api/mangadex/manga/${mdId}/chapters`, {
					params: { lang },
				});
				fetchedChapters = res.data || [];
			} catch (fetchErr) {
				console.warn(
					"Backend chapters fetch failed, attempting client fallback:",
					fetchErr,
				);
			}

			if (fetchedChapters.length === 0) {
				try {
					fetchedChapters = await fetchMangadexChaptersClientSide(mdId, lang);
				} catch (clientErr) {
					console.error("Client fallback for chapters also failed:", clientErr);
				}
			}

			// Guard against race conditions: verify MangaDex ID is still active
			if (manga?.mangadex_id === mdId) {
				setChapters(fetchedChapters);
				setSelectedChapters([]); // Reset selections
				setChapterSearch("");
				setSelectedGroups(["all"]);
				setOnlyShowDuplicates(false);
				setOnlyShowMissing(false);
			}
		} catch (err) {
			console.error("Failed to load chapters:", err);
		} finally {
			setLoadingChapters(false);
		}
	};

	const toggleChapterSelection = (chapId: string) => {
		setSelectedChapters((prev) =>
			prev.includes(chapId)
				? prev.filter((id) => id !== chapId)
				: [...prev, chapId],
		);
	};

	const toggleAllChapters = () => {
		const targetIds: string[] = filteredChapters.map(
			(c: { id: string }) => c.id,
		);
		const allSelected =
			targetIds.length > 0 &&
			targetIds.every((id) => selectedChapters.includes(id));

		if (allSelected) {
			setSelectedChapters((prev) =>
				prev.filter((id) => !targetIds.includes(id)),
			);
		} else {
			setSelectedChapters((prev) => {
				const newSelection = [...prev];
				targetIds.forEach((id) => {
					if (!newSelection.includes(id)) {
						newSelection.push(id);
					}
				});
				return newSelection;
			});
		}
	};

	const triggerDownload = async (force: boolean = false) => {
		if (selectedChapters.length === 0) {
			showAlert({
				title: "No Chapters Selected",
				message: "Please select at least one chapter to download.",
				type: "warning",
			});
			return;
		}

		try {
			setDownloading(true);
			const payload: any = {
				chapters: chapters
					.filter((c) => selectedChapters.includes(c.id))
					.map((c) => ({
						id: c.id,
						chapter: c.chapter,
						title: c.title,
						volume: c.volume,
						group_name: c.group_name,
						group_id: c.group_id,
						publish_at: c.publish_at,
						readable_at: c.readable_at,
						uploader: c.uploader,
						pages: c.pages,
					})),
				lang: selectedLang,
				save_to_disk: saveToDisk,
				force,
			};
			if (saveToDisk && customPath.trim())
				payload.download_path = customPath.trim();

			const res = await client.post(
				`/api/manga/${manga?._id}/download`,
				payload,
			);
			showAlert({
				title: "Download Queued",
				message: "Download task successfully queued in the background!",
				type: "success",
			});
			setIsDownloadOpen(false);

			// Register task globally
			registerNewTask(res.data.task_id);
		} catch (err: any) {
			console.error("Download failed:", err);
			if (err.response?.status === 409) {
				setOverwriteWarningMsg(
					err.response.data.detail || "Thư mục đích không trống.",
				);
				setIsOverwriteConfirmOpen(true);
			} else {
				const errMsg =
					err.response?.data?.detail || "Failed to queue download.";
				showAlert({
					title: "Download Failed",
					message: errMsg,
					type: "error",
				});
			}
		} finally {
			setDownloading(false);
		}
	};

	return {
		isDownloadOpen,
		setIsDownloadOpen,
		saveToDisk,
		setSaveToDisk,
		languages,
		selectedLang,
		setSelectedLang,
		chapters,
		setChapters,
		selectedGroups,
		setSelectedGroups,
		onlyShowDuplicates,
		setOnlyShowDuplicates,
		onlyShowMissing,
		setOnlyShowMissing,
		selectedChapters,
		setSelectedChapters,
		customPath,
		setCustomPath,
		chapterSearch,
		setChapterSearch,
		existingStorageChapters,
		setExistingStorageChapters,
		loadingStorageChapters,
		cleaningLatest,
		lastReadProgress,
		setLastReadProgress,
		...metrics,
		...selection,
		openDownloadModal,
		fetchChapters,
		toggleChapterSelection,
		toggleAllChapters,
		triggerDownload,
	};
}
