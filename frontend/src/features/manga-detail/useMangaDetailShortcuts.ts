import { useEffect, useMemo } from "react";
import type { NavigateFunction } from "react-router-dom";
import { useRegisterShortcuts, useShortcutScope } from "@/hooks/useShortcuts";
import { setPaletteContextCommands } from "@/lib/contextCommands";
import { recordRecentManga } from "@/lib/recentManga";
import type { Manga, MangaDetailTabKey } from "./types";

interface UseMangaDetailShortcutsParams {
	manga: Manga | null;
	activeTab: MangaDetailTabKey;
	setActiveTab: (tab: MangaDetailTabKey) => void;
	isEditingReview: boolean;
	hasOpenModal?: boolean;
	lastReadProgress: {
		last_read_chapter_id?: string;
		last_read_chapter_number?: string | number;
		last_read_page?: number;
	} | null;
	zoomedCoverUrl: string | null;
	setZoomedCoverUrl: (url: string | null) => void;
	navigate: NavigateFunction;
	onStartCreateReview: () => void;
	onOpenEdit: () => void;
}

export function useMangaDetailShortcuts({
	manga,
	activeTab,
	setActiveTab,
	isEditingReview,
	hasOpenModal = false,
	lastReadProgress,
	zoomedCoverUrl,
	setZoomedCoverUrl,
	navigate,
	onStartCreateReview,
	onOpenEdit,
}: UseMangaDetailShortcutsParams): void {
	// Guarded Escape for cover lightbox (single-layer Esc stack)
	useEffect(() => {
		if (!zoomedCoverUrl) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			const openDialogs = document.querySelectorAll(
				'[role="dialog"], [role="alertdialog"]',
			);
			for (const dialog of openDialogs) {
				if (dialog.getAttribute("data-testid") !== "hero-cover-lightbox") {
					return;
				}
			}
			e.preventDefault();
			e.stopPropagation();
			setZoomedCoverUrl(null);
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [zoomedCoverUrl, setZoomedCoverUrl]);

	const detailShortcutsActive = Boolean(
		manga && !isEditingReview && !zoomedCoverUrl && !hasOpenModal,
	);
	useShortcutScope("detail", detailShortcutsActive);

	const detailShortcuts = useMemo(() => {
		if (!manga) return [];
		const hasDex = Boolean(manga.mangadex_id);
		const availableTabs: MangaDetailTabKey[] = hasDex
			? [
					"details",
					"chapters",
					"panels",
					"reviews",
					"art",
					"recommendations",
					"logs",
				]
			: ["details", "chapters", "panels", "reviews", "logs"];

		const stepTab = (delta: number) => {
			const idx = availableTabs.indexOf(activeTab);
			const nextIdx =
				(idx + delta + availableTabs.length) % availableTabs.length;
			setActiveTab(availableTabs[nextIdx]);
		};

		return [
			{
				id: "detail.tab.details",
				scope: "detail" as const,
				keys: "1",
				label: "Tab Chi tiết",
				group: "Trang này" as const,
				handler: () => setActiveTab("details"),
			},
			{
				id: "detail.tab.chapters",
				scope: "detail" as const,
				keys: "2",
				label: "Tab Chapters",
				group: "Trang này" as const,
				handler: () => setActiveTab("chapters"),
			},
			{
				id: "detail.tab.panels",
				scope: "detail" as const,
				keys: "3",
				label: "Tab Panel & Hội thoại",
				group: "Trang này" as const,
				handler: () => setActiveTab("panels"),
			},
			{
				id: "detail.tab.reviews",
				scope: "detail" as const,
				keys: "4",
				label: "Tab Reviews",
				group: "Trang này" as const,
				handler: () => setActiveTab("reviews"),
			},
			{
				id: "detail.tab.art",
				scope: "detail" as const,
				keys: "5",
				label: "Tab Bìa & Art",
				group: "Trang này" as const,
				enabled: hasDex,
				disabledReason: "Cần liên kết MangaDex",
				handler: () => setActiveTab("art"),
			},
			{
				id: "detail.tab.recommendations",
				scope: "detail" as const,
				keys: "6",
				label: "Tab Gợi ý",
				group: "Trang này" as const,
				enabled: hasDex,
				disabledReason: "Cần liên kết MangaDex",
				handler: () => setActiveTab("recommendations"),
			},
			{
				id: "detail.tab.logs",
				scope: "detail" as const,
				keys: "7",
				label: "Tab Nhật ký",
				group: "Trang này" as const,
				handler: () => setActiveTab("logs"),
			},
			{
				id: "detail.tab.prev",
				scope: "detail" as const,
				keys: ",",
				label: "Tab trước",
				group: "Trang này" as const,
				handler: () => stepTab(-1),
			},
			{
				id: "detail.tab.next",
				scope: "detail" as const,
				keys: ".",
				label: "Tab sau",
				group: "Trang này" as const,
				handler: () => stepTab(1),
			},
			{
				id: "detail.read",
				scope: "detail" as const,
				keys: "r",
				label: "Đọc tiếp",
				group: "Trang này" as const,
				handler: () => {
					if (lastReadProgress?.last_read_chapter_id) {
						navigate(
							`/manga/${manga._id}/read/${lastReadProgress.last_read_chapter_id}?page=${lastReadProgress.last_read_page || 1}`,
						);
					} else {
						setActiveTab("chapters");
					}
				},
			},
			{
				id: "detail.new-review",
				scope: "detail" as const,
				keys: "n",
				label: "Viết review mới",
				group: "Trang này" as const,
				handler: () => {
					onStartCreateReview();
				},
			},
			{
				id: "detail.edit-metadata",
				scope: "detail" as const,
				keys: "e",
				label: "Sửa metadata",
				group: "Trang này" as const,
				handler: () => onOpenEdit(),
			},
			{
				id: "detail.back-library",
				scope: "detail" as const,
				keys: "u",
				label: "Về thư viện",
				group: "Điều hướng" as const,
				handler: () => navigate("/"),
			},
		];
	}, [
		manga,
		activeTab,
		setActiveTab,
		lastReadProgress,
		navigate,
		onStartCreateReview,
		onOpenEdit,
	]);

	useRegisterShortcuts(detailShortcuts, detailShortcutsActive);

	// Record recent manga for CommandPalette "Gần đây" list
	useEffect(() => {
		if (!manga?._id || !manga.title) return;
		recordRecentManga({
			id: manga._id,
			title: manga.title,
			author: manga.author,
			cover_url: manga.cover_url,
		});
	}, [manga?._id, manga?.title, manga?.author, manga?.cover_url]);

	// Register contextual commands for CommandPalette when viewing this manga
	useEffect(() => {
		if (!manga || isEditingReview) {
			setPaletteContextCommands([]);
			return;
		}
		const hasDex = Boolean(manga.mangadex_id);
		const readUrl = lastReadProgress?.last_read_chapter_id
			? `/manga/${manga._id}/read/${lastReadProgress.last_read_chapter_id}?page=${lastReadProgress.last_read_page || 1}`
			: undefined;

		setPaletteContextCommands([
			{
				id: "ctx.read",
				label: lastReadProgress?.last_read_chapter_id
					? `Đọc tiếp Ch. ${lastReadProgress.last_read_chapter_number || ""}`
					: "Mở tab Chapters để đọc",
				keywords: ["doc", "read", "chapter", "continue"],
				shortcut: ["R"],
				url: readUrl,
				onSelect: () => {
					if (readUrl) navigate(readUrl);
					else setActiveTab("chapters");
				},
			},
			{
				id: "ctx.new-review",
				label: "Viết review mới",
				keywords: ["review", "viet", "danh gia", "new"],
				shortcut: ["N"],
				onSelect: () => {
					onStartCreateReview();
				},
			},
			{
				id: "ctx.edit-metadata",
				label: "Sửa metadata manga",
				keywords: ["edit", "metadata", "sua"],
				shortcut: ["E"],
				onSelect: () => onOpenEdit(),
			},
			{
				id: "ctx.tab.details",
				label: "Chuyển tab: Chi tiết",
				shortcut: ["1"],
				onSelect: () => setActiveTab("details"),
			},
			{
				id: "ctx.tab.chapters",
				label: "Chuyển tab: Chapters",
				shortcut: ["2"],
				onSelect: () => setActiveTab("chapters"),
			},
			{
				id: "ctx.tab.panels",
				label: "Chuyển tab: Panel & Hội thoại",
				shortcut: ["3"],
				onSelect: () => setActiveTab("panels"),
			},
			{
				id: "ctx.tab.reviews",
				label: "Chuyển tab: Reviews",
				shortcut: ["4"],
				onSelect: () => setActiveTab("reviews"),
			},
			...(hasDex
				? [
						{
							id: "ctx.tab.art",
							label: "Chuyển tab: Bìa & Art",
							shortcut: ["5"],
							onSelect: () => setActiveTab("art"),
						},
						{
							id: "ctx.tab.recommendations",
							label: "Chuyển tab: Gợi ý",
							shortcut: ["6"],
							onSelect: () => setActiveTab("recommendations"),
						},
					]
				: []),
			{
				id: "ctx.tab.logs",
				label: "Chuyển tab: Nhật ký",
				shortcut: ["7"],
				onSelect: () => setActiveTab("logs"),
			},
		]);
		return () => setPaletteContextCommands([]);
	}, [
		manga,
		isEditingReview,
		lastReadProgress,
		navigate,
		setActiveTab,
		onStartCreateReview,
		onOpenEdit,
	]);
}
