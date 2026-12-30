import { Download, Loader2, X } from "lucide-react";
import type React from "react";
import { useLayoutEffect } from "react";
import { useMangaDetailContext } from "../MangaDetailContext";
import { LegacyDownloadChapterGrid } from "./LegacyDownloadChapterGrid";
import { LegacyDownloadConfigSection } from "./LegacyDownloadConfigSection";

export const LegacyDownloadModal: React.FC = () => {
	const {
		manga,
		isDownloadOpen,
		setIsDownloadOpen,
		selectedChapters,
		downloading,
		triggerDownload,
		chapters,
		displayedChapters,
		duplicatesInfo,
	} = useMangaDetailContext();

	useLayoutEffect(() => {
		if (!isDownloadOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || downloading) return;
			const openDialogs = document.querySelectorAll(
				'[role="dialog"], [role="alertdialog"]',
			);
			for (const d of openDialogs) {
				if (d.getAttribute("data-testid") !== "legacy-download-modal") return;
			}
			e.preventDefault();
			e.stopPropagation();
			setIsDownloadOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isDownloadOpen, downloading, setIsDownloadOpen]);

	if (!isDownloadOpen) return null;

	return (
		<div
			role="dialog"
			aria-modal="true"
			aria-label="Download Chapters"
			data-testid="legacy-download-modal"
			className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 overflow-y-auto"
		>
			<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
				{/* Header */}
				<div className="px-6 py-4.5 border-b border-[var(--border-primary)] bg-[var(--bg-card)]/90 backdrop-blur flex justify-between items-center z-10 shrink-0">
					<div className="flex items-center space-x-3.5 min-w-0">
						<div className="p-2.5 rounded-2xl bg-[var(--brand-orange)]/10 text-[var(--brand-orange)] shrink-0">
							<Download size={22} />
						</div>
						<div className="min-w-0">
							<h2 className="text-lg font-bold font-spartan text-[var(--text-primary)] flex items-center gap-2 flex-wrap">
								<span>Download Chapters</span>
								<span className="text-xs font-normal text-zinc-400 hidden sm:inline">
									•
								</span>
								<span
									className="text-sm font-semibold text-[var(--brand-orange)] truncate max-w-[280px] sm:max-w-md"
									title={manga?.title}
								>
									{manga?.title}
								</span>
							</h2>
							<p className="text-xs text-[var(--text-secondary)] mt-0.5">
								Chọn ngôn ngữ, nhóm dịch, phương thức lưu trữ và danh sách
								chương cần tải
							</p>
						</div>
					</div>
					<button
						type="button"
						onClick={() => setIsDownloadOpen(false)}
						className="p-2 rounded-xl text-zinc-400 hover:text-[var(--text-primary)] hover:bg-gray-100 dark:hover:bg-zinc-800 transition cursor-pointer shrink-0 ml-2"
						title="Đóng modal"
					>
						<X size={18} />
					</button>
				</div>

				{/* Scrollable Body */}
				<div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
					<LegacyDownloadConfigSection />
					<LegacyDownloadChapterGrid />
				</div>
				{/* Footer */}
				<div className="px-6 py-4.5 border-t border-[var(--border-primary)] bg-[var(--bg-card)]/95 backdrop-blur flex flex-col sm:flex-row justify-between items-center gap-3 z-10 shrink-0">
					<div className="flex items-center space-x-2 text-xs font-medium text-[var(--text-secondary)]">
						<span className="w-2 h-2 rounded-full bg-[var(--brand-orange)]" />
						<span>
							Đã chọn:{" "}
							<strong className="text-[var(--text-primary)] font-bold">
								{selectedChapters.length}
							</strong>{" "}
							/ {displayedChapters.length} chương
							{duplicatesInfo.uniqueChaptersCount > 0 && (
								<span className="text-zinc-400 ml-1">
									(
									{
										new Set(
											chapters
												.filter((c: any) => selectedChapters.includes(c.id))
												.map((c: any) =>
													String(c.chapter).trim().toLowerCase(),
												),
										).size
									}{" "}
									chap độc nhất)
								</span>
							)}
						</span>
					</div>

					<div className="flex items-center space-x-3 w-full sm:w-auto justify-end">
						<button
							type="button"
							onClick={() => setIsDownloadOpen(false)}
							className="px-5 py-2.5 border border-[var(--border-primary)] rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-gray-100 dark:hover:bg-zinc-800 transition cursor-pointer"
						>
							Hủy
						</button>
						<button
							type="button"
							onClick={() => triggerDownload(false)}
							disabled={downloading || selectedChapters.length === 0}
							className="px-6 py-2.5 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground text-xs font-bold rounded-xl shadow-lg transition disabled:opacity-50 flex items-center space-x-2 cursor-pointer disabled:cursor-not-allowed"
						>
							{downloading ? (
								<>
									<Loader2 size={14} className="animate-spin" />
									<span>Đang khởi tạo...</span>
								</>
							) : (
								<>
									<Download size={14} />
									<span>Tải xuống ({selectedChapters.length}) chương</span>
								</>
							)}
						</button>
					</div>
				</div>
			</div>
		</div>
	);
};
