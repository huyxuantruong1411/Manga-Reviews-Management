import {
	BookOpen,
	Edit2,
	FileText,
	Globe,
	Layers,
	Loader2,
	Sparkles,
	Upload,
	X,
} from "lucide-react";
import type React from "react";
import { useLayoutEffect } from "react";
import { MangaEditCoverPreview } from "../../../components/manga/MangaEditCoverPreview";
import { CreatorLiveSearchInput } from "../../../components/ui/CreatorLiveSearchInput";
import { GroupedTagSelector } from "../../../components/ui/GroupedTagSelector";
import { ORIGINAL_LANGUAGES } from "../detailHelpers";
import { useMangaDetailContext } from "../MangaDetailContext";

export const EditMetadataModal: React.FC = () => {
	const {
		isEditOpen,
		setIsEditOpen,
		handleSaveEdit,
		editTitle,
		setEditTitle,
		editAuthor,
		setEditAuthor,
		editArtist,
		setEditArtist,
		editOriginalLanguage,
		setEditOriginalLanguage,
		editStatus,
		setEditStatus,
		descriptionTextareaRef,
		editDescription,
		setEditDescription,
		autoResizeDescription,
		editYear,
		setEditYear,
		editPublicationDemographic,
		setEditPublicationDemographic,
		editContentRating,
		setEditContentRating,
		editVolumes,
		setEditVolumes,
		editChapters,
		setEditChapters,
		editPublishedStartDate,
		setEditPublishedStartDate,
		editPublishedEndDate,
		setEditPublishedEndDate,
		allTags,
		editTags,
		setEditTags,
		manga,
		settings,
		shouldBlur,
		editCoverPreview,
		handleEditCoverChange,
		updating,
	} = useMangaDetailContext();

	useLayoutEffect(() => {
		if (!isEditOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || updating) return;
			const openDialogs = document.querySelectorAll(
				'[role="dialog"], [role="alertdialog"]',
			);
			for (const d of openDialogs) {
				if (d.getAttribute("data-testid") !== "edit-metadata-modal") return;
			}
			e.preventDefault();
			e.stopPropagation();
			setIsEditOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isEditOpen, updating, setIsEditOpen]);

	return (
		<>
			{/* Edit Metadata Modal */}
			{isEditOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="Edit Manga & Review Metadata"
					data-testid="edit-metadata-modal"
					className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 md:p-6 overflow-y-auto"
				>
					<form
						onSubmit={handleSaveEdit}
						className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl relative overflow-hidden animate-in fade-in zoom-in-95 duration-200"
					>
						{/* Modal Header */}
						<div className="px-6 py-4 border-b border-[var(--border-primary)] bg-[var(--bg-card)]/90 backdrop-blur flex justify-between items-center z-10 shrink-0">
							<div className="flex items-center space-x-3">
								<div className="p-2.5 rounded-2xl bg-[var(--brand-orange)]/10 text-[var(--brand-orange)]">
									<Edit2 size={20} />
								</div>
								<div>
									<h2 className="text-lg font-bold font-spartan text-[var(--text-primary)]">
										Edit Manga & Review Metadata
									</h2>
									<p className="text-xs text-[var(--text-secondary)]">
										Configure core details, publishing info, synopsis, and
										visual assets
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => setIsEditOpen(false)}
								className="p-2 rounded-xl text-zinc-400 hover:text-[var(--text-primary)] hover:bg-gray-100 dark:hover:bg-zinc-800 transition cursor-pointer"
								title="Close modal"
							>
								<X size={18} />
							</button>
						</div>

						{/* Scrollable Form Body */}
						<div className="flex-1 overflow-y-auto p-6 space-y-6">
							{/* Group 1: Core Manga Identity */}
							<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-4">
								<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
									<BookOpen size={15} />
									<span>General Information</span>
								</div>

								<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
									{/* Title */}
									<div className="md:col-span-2">
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Manga Title <span className="text-rose-500">*</span>
										</label>
										<input
											type="text"
											required
											value={editTitle}
											onChange={(e) => setEditTitle(e.target.value)}
											placeholder="Enter official manga title..."
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>

									{/* Author */}
									<CreatorLiveSearchInput
										label="Author"
										role="author"
										value={editAuthor}
										onChange={setEditAuthor}
										placeholder="e.g. Oda Eiichiro"
									/>

									{/* Artist */}
									<CreatorLiveSearchInput
										label="Artist"
										role="artist"
										value={editArtist}
										onChange={setEditArtist}
										placeholder="e.g. Yusuke Murata"
									/>

									{/* Original Language (Select Dropdown) */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											<span className="flex items-center space-x-1.5">
												<Globe size={13} className="text-zinc-400" />
												<span>Original Language</span>
											</span>
										</label>
										<select
											value={editOriginalLanguage}
											onChange={(e) => setEditOriginalLanguage(e.target.value)}
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition cursor-pointer"
										>
											<option value="">Unknown / Not Specified</option>
											{ORIGINAL_LANGUAGES.map((lang) => (
												<option key={lang.code} value={lang.code}>
													{lang.label}
												</option>
											))}
											{editOriginalLanguage &&
												!ORIGINAL_LANGUAGES.some(
													(l) => l.code === editOriginalLanguage.toLowerCase(),
												) && (
													<option value={editOriginalLanguage}>
														{editOriginalLanguage.toUpperCase()} (Custom)
													</option>
												)}
										</select>
									</div>

									{/* Publishing Status */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Publishing Status
										</label>
										<select
											value={editStatus}
											onChange={(e) => setEditStatus(e.target.value)}
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition cursor-pointer"
										>
											<option value="">Unknown</option>
											<option value="ongoing">Ongoing</option>
											<option value="completed">Completed</option>
											<option value="hiatus">Hiatus</option>
											<option value="cancelled">Cancelled</option>
										</select>
									</div>
								</div>
							</div>

							{/* Group 2: Description / Synopsis (Auto-resizing & Wrap) */}
							<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-3">
								<div className="flex items-center justify-between">
									<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
										<FileText size={15} />
										<span>Description / Synopsis</span>
									</div>
									<div className="flex items-center space-x-2 text-[11px] text-[var(--text-secondary)] font-mono">
										<span>{editDescription.length.toLocaleString()} chars</span>
										<span>•</span>
										<span>
											{editDescription.trim()
												? editDescription.trim().split(/\s+/).length
												: 0}{" "}
											words
										</span>
									</div>
								</div>

								<div className="relative">
									<textarea
										ref={descriptionTextareaRef}
										value={editDescription}
										onChange={(e) => {
											setEditDescription(e.target.value);
											autoResizeDescription();
										}}
										onInput={autoResizeDescription}
										rows={4}
										placeholder="Enter detailed plot synopsis, story overview, or background notes. Text wraps and automatically expands as you type..."
										className="w-full px-4 py-3 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm leading-relaxed whitespace-pre-wrap break-words resize-none focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition min-h-[140px] max-h-[460px] overflow-y-auto font-sans"
									/>
								</div>
								<p className="text-[11px] text-[var(--text-secondary)]">
									The synopsis box automatically expands vertically to
									accommodate long text without cutting off paragraphs.
								</p>
							</div>

							{/* Group 3: Publication Details & Scope */}
							<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-4">
								<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
									<Layers size={15} />
									<span>Publication Details & Scope</span>
								</div>

								{/* Scope Triplet: Year, Demographic, Content Rating */}
								<div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
									{/* Year */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Publishing Year
										</label>
										<input
											type="text"
											value={editYear}
											onChange={(e) => setEditYear(e.target.value)}
											placeholder="e.g. 2024"
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>

									{/* Publication Demographic */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Demographic
										</label>
										<select
											value={editPublicationDemographic}
											onChange={(e) =>
												setEditPublicationDemographic(e.target.value)
											}
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition cursor-pointer"
										>
											<option value="">None</option>
											<option value="shounen">Shounen</option>
											<option value="shoujo">Shoujo</option>
											<option value="seinen">Seinen</option>
											<option value="josei">Josei</option>
										</select>
									</div>

									{/* Content Rating */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Content Rating
										</label>
										<select
											value={editContentRating}
											onChange={(e) => setEditContentRating(e.target.value)}
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition cursor-pointer"
										>
											<option value="">None</option>
											<option value="safe">Safe</option>
											<option value="suggestive">Suggestive</option>
											<option value="erotica">Erotica</option>
											<option value="pornographic">Pornographic</option>
										</select>
									</div>
								</div>

								{/* Volumes, Chapters, Start Date, End Date */}
								<div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1">
									{/* Volumes */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Volumes
										</label>
										<input
											type="number"
											min="0"
											value={editVolumes}
											onChange={(e) =>
												setEditVolumes(
													e.target.value === "" ? "" : Number(e.target.value),
												)
											}
											placeholder="e.g. 12"
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>

									{/* Chapters */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Chapters
										</label>
										<input
											type="number"
											min="0"
											value={editChapters}
											onChange={(e) =>
												setEditChapters(
													e.target.value === "" ? "" : Number(e.target.value),
												)
											}
											placeholder="e.g. 104"
											className="w-full px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>

									{/* Start Date */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											Start Date
										</label>
										<input
											type="date"
											value={editPublishedStartDate}
											onChange={(e) =>
												setEditPublishedStartDate(e.target.value)
											}
											className="w-full px-3 py-2 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>

									{/* End Date */}
									<div>
										<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-1.5">
											End Date
										</label>
										<input
											type="date"
											value={editPublishedEndDate}
											onChange={(e) => setEditPublishedEndDate(e.target.value)}
											className="w-full px-3 py-2 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/40 focus:border-[var(--brand-orange)] transition"
										/>
									</div>
								</div>
							</div>

							{/* Group 4: Custom Tag Assignment */}
							{allTags.length > 0 && (
								<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-3">
									<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
										<Sparkles size={15} />
										<span>Tags & Taxonomy</span>
									</div>
									<GroupedTagSelector
										allTags={allTags}
										selectedTags={editTags}
										onChange={setEditTags}
										label="Assign Tags"
										placeholder="Search tags to assign..."
									/>
								</div>
							)}

							{/* Group 5: Cover Artwork */}
							<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-3">
								<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
									<Upload size={15} />
									<span>Cover Artwork</span>
								</div>
								<div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
									<label className="flex items-center space-x-2 px-4 py-2.5 border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] rounded-xl cursor-pointer transition shadow-sm">
										<Upload size={16} className="text-[var(--brand-orange)]" />
										<span className="text-xs font-bold text-[var(--text-primary)]">
											Upload New Cover
										</span>
										<input
											type="file"
											accept="image/*"
											className="hidden"
											onChange={handleEditCoverChange}
										/>
									</label>
									<MangaEditCoverPreview
										editCoverPreview={editCoverPreview}
										currentCoverUrl={manga?.cover_url}
										coverCensored={manga?.cover_censored}
										contentRating={manga?.content_rating}
										streaming={settings.enabled}
										isBlurred={
											Boolean(manga?.cover_censored) || shouldBlur(manga)
										}
									/>
								</div>
							</div>
						</div>

						{/* Sticky Modal Footer */}
						<div className="px-6 py-4 border-t border-[var(--border-primary)] bg-[var(--bg-card)]/90 backdrop-blur flex items-center justify-between shrink-0">
							<span className="text-xs text-[var(--text-secondary)] hidden sm:inline">
								Changes will be saved and tracked in activity history.
							</span>
							<div className="flex items-center space-x-3 ml-auto">
								<button
									type="button"
									onClick={() => setIsEditOpen(false)}
									className="px-4 py-2 border border-[var(--border-primary)] rounded-xl text-xs font-bold text-[var(--text-secondary)] hover:bg-gray-100 dark:hover:bg-zinc-800 transition cursor-pointer"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={updating}
									className="px-6 py-2 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground text-xs font-bold rounded-xl transition shadow-sm flex items-center space-x-2 cursor-pointer disabled:opacity-50"
								>
									{updating && <Loader2 size={14} className="animate-spin" />}
									<span>{updating ? "Saving..." : "Save Changes"}</span>
								</button>
							</div>
						</div>
					</form>
				</div>
			)}
		</>
	);
};
