import { AlertTriangle, X } from "lucide-react";
import type React from "react";
import { useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { CountryFlag } from "@/components/ui/CountryFlag";
import { SourceDownloadDialog } from "../../../components/manga/download/SourceDownloadDialog";
import { MetadataComparisonDrawer } from "../../../components/manga/MetadataComparisonDrawer";
import { getFlagInfo } from "../detailHelpers";
import { useMangaDetailContext } from "../MangaDetailContext";

export const DetailAuxModals: React.FC = () => {
	const {
		isOverwriteConfirmOpen,
		setIsOverwriteConfirmOpen,
		overwriteWarningMsg,
		triggerDownload,
		zoomedCoverUrl,
		setZoomedCoverUrl,
		isTitleModalOpen,
		setIsTitleModalOpen,
		getTitleOptions,
		appendCleanedTitle,
		manga,
		isSourceDownloadOpen,
		setIsSourceDownloadOpen,
		isMetadataComparisonOpen,
		setIsMetadataComparisonOpen,
		fetchMangaDetails,
	} = useMangaDetailContext();

	useLayoutEffect(() => {
		if (!isOverwriteConfirmOpen && !isTitleModalOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented) return;
			if (isTitleModalOpen) {
				e.preventDefault();
				e.stopPropagation();
				setIsTitleModalOpen(false);
			} else if (isOverwriteConfirmOpen) {
				e.preventDefault();
				e.stopPropagation();
				setIsOverwriteConfirmOpen(false);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [
		isOverwriteConfirmOpen,
		isTitleModalOpen,
		setIsOverwriteConfirmOpen,
		setIsTitleModalOpen,
	]);

	return (
		<>
			{/* Overwrite Confirmation Modal */}
			{isOverwriteConfirmOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Cảnh báo thư mục tải xuống"
					data-testid="overwrite-confirm-modal"
					className="fixed inset-0 z-[110] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
				>
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl w-full max-w-md overflow-hidden flex flex-col shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
						{/* Header */}
						<div className="p-6 border-b border-[var(--border-primary)] flex justify-between items-center">
							<h2 className="text-lg font-bold flex items-center space-x-2 text-amber-500">
								<AlertTriangle size={20} />
								<span>Cảnh báo thư mục tải xuống</span>
							</h2>
							<button
								type="button"
								onClick={() => setIsOverwriteConfirmOpen(false)}
								className="p-1 rounded text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 cursor-pointer"
							>
								<X size={18} />
							</button>
						</div>

						{/* Body */}
						<div className="p-6 text-sm text-[var(--text-secondary)] whitespace-pre-wrap leading-relaxed">
							{overwriteWarningMsg}
						</div>

						{/* Footer */}
						<div className="p-6 border-t border-[var(--border-primary)] flex justify-end space-x-3 bg-gray-50/50 dark:bg-zinc-900/30">
							<button
								type="button"
								onClick={() => setIsOverwriteConfirmOpen(false)}
								className="px-4 py-2 border border-[var(--border-primary)] rounded-xl text-sm font-bold text-[var(--text-secondary)] hover:bg-gray-50 dark:hover:bg-zinc-800 transition"
							>
								Hủy
							</button>
							<button
								type="button"
								onClick={() => {
									setIsOverwriteConfirmOpen(false);
									triggerDownload(true);
								}}
								className="px-5 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl shadow-lg transition"
							>
								Tiếp tục & Ghi đè
							</button>
						</div>
					</div>
				</div>
			)}

			{/* Lightbox Zoom Portal/Overlay */}
			{zoomedCoverUrl &&
				typeof document !== "undefined" &&
				createPortal(
					<div
						role="dialog"
						aria-modal="true"
						aria-label="Zoomed cover preview"
						data-testid="hero-cover-lightbox"
						className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 cursor-zoom-out animate-in fade-in duration-200"
						onClick={() => setZoomedCoverUrl(null)}
					>
						<button
							type="button"
							aria-label="Close cover preview"
							onClick={(e) => {
								e.stopPropagation();
								setZoomedCoverUrl(null);
							}}
							className="absolute top-3 right-3 sm:top-5 sm:right-5 p-2.5 rounded-full bg-black/40 hover:bg-white/15 text-white/70 hover:text-white transition cursor-pointer"
						>
							<X size={22} />
						</button>
						<img
							src={zoomedCoverUrl}
							alt="Zoomed cover"
							onClick={(e) => e.stopPropagation()}
							className="max-w-[94vw] max-h-[88vh] sm:max-h-[92vh] w-auto h-auto object-contain rounded-lg shadow-2xl cursor-default animate-in zoom-in-95 duration-200"
						/>
					</div>,
					document.body,
				)}

			{/* Select Title to Append Popup Modal */}
			{isTitleModalOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Select Title to Append"
					data-testid="select-title-modal"
					className="fixed inset-0 z-[130] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
				>
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-lg p-6 space-y-4 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
						{/* Header */}
						<div className="flex justify-between items-center border-b border-[var(--border-primary)] pb-3">
							<div>
								<h3 className="text-lg font-spartan font-bold text-[var(--text-primary)]">
									Select Title to Append
								</h3>
								<p className="text-xs text-[var(--text-secondary)] mt-0.5">
									Choose a title format to append to your download destination
									path.
								</p>
							</div>
							<button
								type="button"
								onClick={() => setIsTitleModalOpen(false)}
								className="p-1 rounded-lg text-zinc-400 hover:bg-gray-100 dark:hover:bg-zinc-800 transition cursor-pointer"
							>
								<X size={18} />
							</button>
						</div>

						{/* List of Titles */}
						<div className="space-y-2 max-h-96 overflow-y-auto pr-1">
							{getTitleOptions().map((opt: any, idx: number) => {
								const flag = getFlagInfo(opt.lang);
								return (
									<button
										key={idx}
										type="button"
										onClick={() => {
											appendCleanedTitle(opt.value);
											setIsTitleModalOpen(false);
										}}
										className="w-full text-left p-3.5 border border-[var(--border-primary)] rounded-2xl flex items-start gap-3.5 hover:bg-[var(--brand-orange)]/5 hover:border-[var(--brand-orange)]/30 transition duration-150 group cursor-pointer"
									>
										{/* Flag and language indicator */}
										<div className="flex flex-col items-center gap-1 shrink-0 mt-0.5">
											<CountryFlag
												code={flag.countryCode}
												title={flag.label}
												className="h-4 w-6 shadow-sm"
											/>
											<span className="text-[9px] font-extrabold text-zinc-400 group-hover:text-[var(--brand-orange)] transition uppercase">
												{flag.label}
											</span>
										</div>

										{/* Title string */}
										<div className="flex-1 space-y-1">
											<p className="text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--brand-orange)] transition leading-relaxed break-words whitespace-pre-wrap">
												{opt.title}
											</p>
											{flag.isRomanized && (
												<span className="inline-block px-1.5 py-0.5 text-[8px] bg-zinc-100 dark:bg-zinc-800 text-[var(--text-secondary)] border border-[var(--border-primary)] rounded font-mono font-extrabold uppercase scale-90 origin-left">
													Romanized (RO)
												</span>
											)}
										</div>
									</button>
								);
							})}
						</div>

						{/* Cancel Footer */}
						<div className="pt-3 border-t border-[var(--border-primary)] flex justify-end">
							<button
								type="button"
								onClick={() => setIsTitleModalOpen(false)}
								className="px-5 py-2 border border-[var(--border-primary)] rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-gray-50 dark:hover:bg-zinc-800 transition"
							>
								Close
							</button>
						</div>
					</div>
				</div>
			)}
			{manga && (
				<SourceDownloadDialog
					isOpen={isSourceDownloadOpen}
					onClose={() => setIsSourceDownloadOpen(false)}
					mangaId={manga._id}
					mangaTitle={manga.title}
					mangadexId={manga.mangadex_id}
					defaultSource={manga.mangadex_id ? "mangadex" : "mangafire"}
					onDownloadStarted={() => {
						fetchMangaDetails();
					}}
				/>
			)}
			{manga && (
				<MetadataComparisonDrawer
					isOpen={isMetadataComparisonOpen}
					onClose={() => setIsMetadataComparisonOpen(false)}
					mangaId={manga._id}
					mangaTitle={manga.title}
					source={manga.mangadex_id ? "mangadex" : "mangafire"}
					sourceWorkId={manga.mangadex_id || manga._id}
					onApplied={() => {
						fetchMangaDetails();
					}}
				/>
			)}
		</>
	);
};
