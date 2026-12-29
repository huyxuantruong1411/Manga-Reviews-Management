import {
	AlertTriangle,
	BookOpen,
	Check,
	CheckCircle2,
	DownloadCloud,
	Filter,
	Loader2,
	RefreshCw,
	Search,
	Sparkles,
	X,
	Zap,
} from "lucide-react";
import type React from "react";
import { Skeleton } from "../../../components/ui/skeleton";
import { useMangaDetailContext } from "../MangaDetailContext";

export const LegacyDownloadChapterGrid: React.FC = () => {
	const {
		displayedChapters,
		filteredChapters,
		chapterSearch,
		setChapterSearch,
		onlyShowMissing,
		setOnlyShowMissing,
		missingStats,
		handleSelectMissingChapters,
		onlyShowDuplicates,
		setOnlyShowDuplicates,
		duplicatesInfo,
		handleAutoDeduplicate,
		handleDeduplicateCurrentSelection,
		selectedChapters,
		toggleAllChapters,
		toggleChapterSelection,
		loadingStorageChapters,
		existingStorageChapters,
		latestStoredChapter,
		cleaningLatest,
		handleCleanupAndRedownloadFromLatest,
		storageChapterMap,
		loadingChapters,
		selectedDuplicatesInfo,
	} = useMangaDetailContext();
	return (
		<>
			{/* Group 3: Chapters List */}
			<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider flex-wrap">
						<BookOpen size={15} />
						<span>Danh sách chương ({displayedChapters.length})</span>
						{duplicatesInfo.uniqueChaptersCount > 0 &&
							duplicatesInfo.uniqueChaptersCount !==
								displayedChapters.length && (
								<span className="text-[11px] font-semibold text-zinc-400 normal-case">
									({duplicatesInfo.uniqueChaptersCount} chap duy nhất)
								</span>
							)}
						{selectedChapters.length > 0 && (
							<span className="px-2 py-0.5 rounded-full bg-[var(--brand-orange)]/15 text-[var(--brand-orange)] text-[10px] font-bold">
								{selectedChapters.length} đã chọn
							</span>
						)}
					</div>

					<div className="flex items-center gap-2 flex-wrap">
						{/* Chapter Search Filter */}
						<div className="relative min-w-[160px] sm:min-w-[190px]">
							<Search
								size={13}
								className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
							/>
							<input
								type="text"
								value={chapterSearch}
								onChange={(e) => setChapterSearch(e.target.value)}
								placeholder="Tìm số hoặc tên chương..."
								className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-xs focus:outline-none focus:ring-1 focus:ring-[var(--brand-orange)] transition"
							/>
							{chapterSearch && (
								<button
									type="button"
									onClick={() => setChapterSearch("")}
									className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-[var(--text-primary)] cursor-pointer"
								>
									<X size={12} />
								</button>
							)}
						</div>

						{/* Quick Action: Select Only Missing Chapters */}
						{missingStats.missingUnique > 0 && (
							<button
								type="button"
								onClick={handleSelectMissingChapters}
								className="px-3 py-1.5 rounded-xl border border-blue-500/30 bg-blue-500/10 hover:bg-blue-500/20 text-xs font-bold text-blue-700 dark:text-blue-300 transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 shadow-xs"
								title="Chỉ chọn những chương chưa có trong kho lưu trữ (tự động loại bỏ trùng lặp)"
							>
								<CheckCircle2
									size={13}
									className="text-blue-600 dark:text-blue-400"
								/>
								<span>Chọn chap thiếu ({missingStats.missingUnique})</span>
							</button>
						)}

						{/* Auto Deduplicate Quick Action */}
						{duplicatesInfo.duplicateCount > 0 && (
							<button
								type="button"
								onClick={handleAutoDeduplicate}
								className="px-3 py-1.5 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-bold text-amber-700 dark:text-amber-300 transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 shadow-xs"
								title="Tự động chọn 1 bản dịch duy nhất cho mỗi chương, loại bỏ các bản dịch trùng lặp"
							>
								<Sparkles
									size={13}
									className="text-amber-600 dark:text-amber-400"
								/>
								<span>Tự động lọc</span>
							</button>
						)}

						{/* Select All Toggle */}
						<button
							type="button"
							onClick={toggleAllChapters}
							className="px-3 py-1.5 rounded-xl border border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--brand-orange)] text-xs font-bold text-[var(--brand-orange)] transition cursor-pointer whitespace-nowrap"
						>
							{filteredChapters.length > 0 &&
							filteredChapters.every((c: { id: string }) =>
								selectedChapters.includes(c.id),
							)
								? "Bỏ chọn tất cả"
								: "Chọn tất cả"}
						</button>
					</div>
				</div>

				{/* Storage & Resume Intelligence Banner */}
				{existingStorageChapters.length > 0 && (
					<div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/30 text-blue-900 dark:text-blue-200 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 shadow-xs animate-in fade-in duration-200">
						<div className="flex items-start gap-3 min-w-0">
							<div className="p-2 rounded-xl bg-blue-500/20 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5">
								{loadingStorageChapters ? (
									<Loader2 size={18} className="animate-spin" />
								) : (
									<DownloadCloud size={18} />
								)}
							</div>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="text-xs font-bold text-blue-800 dark:text-blue-200">
										Kho lưu trữ: Đã tải {missingStats.storedUnique} /{" "}
										{missingStats.totalUnique} chap
									</span>
									{missingStats.missingUnique > 0 ? (
										<span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
											Còn thiếu {missingStats.missingUnique} chap
										</span>
									) : (
										<span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-bold text-[10px]">
											Đã tải trọn bộ
										</span>
									)}
									{latestStoredChapter && (
										<span className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
											(Chap cao nhất:{" "}
											<strong>Ch. {latestStoredChapter.chapter_number}</strong>)
										</span>
									)}
								</div>
								<p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
									{missingStats.missingUnique > 0
										? "Hệ thống phát hiện manga này đã có một phần chương. Bạn có thể chọn tải tiếp các chap còn thiếu hoặc xóa chap gần nhất nếu bị hủy giữa chừng."
										: "Toàn bộ các chương của manga này đã có trong bộ nhớ lưu trữ."}
								</p>
							</div>
						</div>

						<div className="flex items-center gap-2 self-stretch md:self-auto shrink-0 flex-wrap">
							{missingStats.missingUnique > 0 && (
								<button
									type="button"
									onClick={handleSelectMissingChapters}
									className="flex-1 md:flex-initial px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
									title="Chỉ chọn những chương chưa được tải về máy (tự động loại bỏ chương trùng lặp giữa các nhóm dịch)"
								>
									<CheckCircle2 size={14} />
									<span>Tải chap còn thiếu ({missingStats.missingUnique})</span>
								</button>
							)}

							{latestStoredChapter && (
								<button
									type="button"
									disabled={cleaningLatest}
									onClick={handleCleanupAndRedownloadFromLatest}
									className="flex-1 md:flex-initial px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 active:scale-95 text-rose-700 dark:text-rose-300 text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap disabled:opacity-50"
									title={`Xóa Chap ${latestStoredChapter.chapter_number} (nếu bị dở dang/thiếu trang do huỷ giữa chừng) và chọn tải lại từ Chap ${latestStoredChapter.chapter_number} đến cuối`}
								>
									{cleaningLatest ? (
										<Loader2 size={13} className="animate-spin text-rose-500" />
									) : (
										<RefreshCw size={13} />
									)}
									<span>
										Xóa Chap {latestStoredChapter.chapter_number} & Tải từ đó
										đến cuối
									</span>
								</button>
							)}

							{missingStats.missingUnique > 0 && (
								<button
									type="button"
									onClick={() => setOnlyShowMissing((prev: any) => !prev)}
									className={`flex-1 md:flex-initial px-3 py-2 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
										onlyShowMissing
											? "bg-blue-600 text-white border-blue-600"
											: "bg-[var(--bg-card)] border-blue-500/40 text-blue-700 dark:text-blue-300 hover:bg-blue-500/10"
									}`}
								>
									<Filter size={13} />
									<span>
										{onlyShowMissing
											? "Xem tất cả"
											: `Chỉ xem chap thiếu (${missingStats.missingUnique})`}
									</span>
								</button>
							)}
						</div>
					</div>
				)}

				{/* Duplicate Notification & Resolution Banner */}
				{duplicatesInfo.duplicateCount > 0 && (
					<div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs animate-in fade-in duration-200">
						<div className="flex items-start gap-3 min-w-0">
							<div className="p-2 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5">
								<AlertTriangle size={18} />
							</div>
							<div className="min-w-0">
								<div className="flex items-center gap-2 flex-wrap">
									<span className="text-xs font-bold text-amber-800 dark:text-amber-200">
										Phát hiện {duplicatesInfo.duplicateCount} số chương có nhiều
										bản dịch ({duplicatesInfo.totalDuplicateCount} bản dịch
										trùng lặp)
									</span>
									<span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold text-[10px]">
										Trùng lặp chap
									</span>
								</div>
								<p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-0.5 leading-relaxed">
									Nhiều nhóm dịch cùng thực hiện chung một số chương. Tải trùng
									lặp có thể dẫn đến việc tệp bị ghi đè. Bạn có thể dùng tính
									năng tự động chọn lọc để lấy 1 bản dịch tối ưu nhất cho mỗi
									chương.
								</p>
							</div>
						</div>

						<div className="flex items-center gap-2 self-stretch sm:self-auto shrink-0 flex-wrap">
							<button
								type="button"
								onClick={handleAutoDeduplicate}
								className="flex-1 sm:flex-initial px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap"
								title="Tự động chọn 1 bản dịch tối ưu cho từng số chương, ưu tiên nhóm dịch lớn nhất và thông tin đầy đủ nhất"
							>
								<Sparkles size={14} />
								<span>Tự động chọn lọc (Không trùng)</span>
							</button>
							<button
								type="button"
								onClick={() => setOnlyShowDuplicates((prev: any) => !prev)}
								className={`flex-1 sm:flex-initial px-3 py-2 rounded-xl border text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
									onlyShowDuplicates
										? "bg-amber-600 text-white border-amber-600"
										: "bg-[var(--bg-card)] border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
								}`}
							>
								<Filter size={13} />
								<span>
									{onlyShowDuplicates
										? "Xem tất cả"
										: `Chỉ xem chap trùng (${duplicatesInfo.totalDuplicateCount})`}
								</span>
							</button>
						</div>
					</div>
				)}

				{/* Chapter Cards Grid */}
				{loadingChapters ? (
					<div
						role="status"
						aria-busy="true"
						className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[340px] p-1 border border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]/50"
					>
						<span className="sr-only">
							Đang tải danh sách chương từ MangaDex...
						</span>
						{Array.from({ length: 6 }, (_, i) => `skel-chap-load-${i}`).map(
							(k) => (
								<Skeleton key={k} className="h-16 rounded-xl" />
							),
						)}
					</div>
				) : filteredChapters.length > 0 ? (
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-[340px] overflow-y-auto p-1 border border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]/50">
						{filteredChapters.map((chap: any) => {
							const isSelected = selectedChapters.includes(chap.id);
							const chapKey = String(chap.chapter ?? "")
								.trim()
								.toLowerCase();
							const isDuplicate = duplicatesInfo.duplicateKeys.has(chapKey);
							const duplicateVariants = isDuplicate
								? duplicatesInfo.chapMap.get(chapKey)
								: [];
							const storedChap = storageChapterMap.get(chapKey);
							const isLatestStored =
								latestStoredChapter &&
								String(latestStoredChapter.chapter_number)
									.trim()
									.toLowerCase() === chapKey;

							return (
								<div
									key={chap.id}
									onClick={() => toggleChapterSelection(chap.id)}
									className={`p-3 rounded-xl border text-left transition-all duration-150 flex items-start gap-2.5 cursor-pointer select-none group relative ${
										isSelected
											? "bg-[var(--brand-orange)]/10 border-[var(--brand-orange)] shadow-xs ring-1 ring-[var(--brand-orange)]/30"
											: isDuplicate
												? "bg-[var(--bg-card)] border-amber-500/30 hover:border-amber-500/60 hover:bg-amber-500/5"
												: "bg-[var(--bg-card)] border-[var(--border-primary)] hover:border-zinc-400/70 dark:hover:border-zinc-600 hover:bg-zinc-500/5"
									}`}
								>
									{/* Selection Checkbox */}
									<div
										className={`w-4 h-4 mt-0.5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
											isSelected
												? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground"
												: isDuplicate
													? "border-amber-500/60 group-hover:border-[var(--brand-orange)]"
													: "border-zinc-400/50 dark:border-zinc-600 group-hover:border-[var(--brand-orange)]"
										}`}
									>
										{isSelected && <Check size={11} className="stroke-[3]" />}
									</div>

									{/* Chapter Details */}
									<div className="min-w-0 flex-1">
										<div className="flex items-center justify-between gap-1.5 flex-wrap">
											<div className="flex items-center gap-1.5 min-w-0 flex-wrap">
												<span
													className={`text-xs font-bold ${isSelected ? "text-[var(--brand-orange)]" : "text-[var(--text-primary)]"}`}
												>
													Ch. {chap.chapter}
												</span>

												{/* Stored / Missing Badge */}
												{storedChap ? (
													<span
														className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border border-emerald-500/25 shrink-0 flex items-center gap-1"
														title="Chương này đã có trong bộ nhớ lưu trữ"
													>
														<CheckCircle2 size={10} /> Đã tải (
														{storedChap.page_count ||
															storedChap.pages?.length ||
															"?"}{" "}
														trang)
													</span>
												) : (
													<span className="text-[10px] font-medium px-1.5 py-0.2 rounded-full bg-zinc-500/10 text-zinc-500 dark:text-zinc-400 border border-[var(--border-primary)] shrink-0">
														Chưa tải
													</span>
												)}

												{/* Latest Stored Indicator */}
												{isLatestStored && (
													<span
														className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-blue-500/15 text-blue-700 dark:text-blue-300 border border-blue-500/25 shrink-0 flex items-center gap-1"
														title="Chương mới nhất đã tải (có thể bị dở dang nếu huỷ giữa chừng)"
													>
														<Zap size={10} /> Chap gần nhất
													</span>
												)}

												{isDuplicate && (
													<span
														className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25 shrink-0"
														title={`Có ${duplicateVariants?.length || 2} bản dịch cho chương này giữa các nhóm`}
													>
														Trùng ({duplicateVariants?.length || 2})
													</span>
												)}
											</div>
											{chap.volume ? (
												<span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 shrink-0">
													Vol. {chap.volume}
												</span>
											) : (
												<span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-500/10 text-zinc-400 border border-zinc-500/20 shrink-0">
													No Volume
												</span>
											)}
										</div>

										{chap.title ? (
											<p
												className="text-xs font-medium text-[var(--text-secondary)] mt-0.5 line-clamp-1 leading-snug break-words"
												title={chap.title}
											>
												{chap.title}
											</p>
										) : (
											<p className="text-[11px] italic text-zinc-400 mt-0.5">
												Không có tiêu đề
											</p>
										)}

										{/* Scanlation Group, Pages, Uploader & Date Badges */}
										<div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
											<span className="px-2 py-0.5 rounded-md bg-zinc-500/10 border border-[var(--border-primary)] text-[10px] font-medium text-[var(--text-secondary)] truncate max-w-full">
												👥 {chap.group_name || "No Group"}
											</span>
											{chap.pages > 0 && (
												<span className="px-1.5 py-0.5 rounded-md bg-zinc-500/10 border border-[var(--border-primary)] text-[10px] font-medium text-[var(--text-secondary)] shrink-0">
													{chap.pages} trang
												</span>
											)}
											{chap.uploader && (
												<span
													className="px-1.5 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/20 text-[10px] font-medium text-blue-600 dark:text-blue-400 shrink-0 truncate max-w-[120px]"
													title={`Người đăng: ${chap.uploader}`}
												>
													👤 {chap.uploader}
												</span>
											)}
											{chap.publish_at && (
												<span
													className="text-[10px] text-zinc-400 shrink-0"
													title={`Ngày đăng: ${new Date(chap.publish_at).toLocaleString()}`}
												>
													📅 {new Date(chap.publish_at).toLocaleDateString()}
												</span>
											)}
										</div>
									</div>
								</div>
							);
						})}
					</div>
				) : (
					<div className="text-center py-14 space-y-2 border border-dashed border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]/40">
						<BookOpen size={24} className="mx-auto text-zinc-400" />
						<p className="text-xs text-[var(--text-secondary)] font-medium">
							{chapterSearch.trim()
								? `Không tìm thấy chương nào khớp với "${chapterSearch}".`
								: onlyShowMissing
									? "Tuyệt vời! Không còn chương nào bị thiếu, bạn đã tải đầy đủ toàn bộ chương."
									: onlyShowDuplicates
										? "Không có chương nào bị trùng lặp giữa các nhóm dịch đã chọn."
										: "Không có chương nào khả dụng cho ngôn ngữ hoặc nhóm dịch này."}
						</p>
						{(chapterSearch.trim() ||
							onlyShowDuplicates ||
							onlyShowMissing) && (
							<div className="flex items-center justify-center gap-3 pt-1">
								{chapterSearch.trim() && (
									<button
										type="button"
										onClick={() => setChapterSearch("")}
										className="text-xs text-[var(--brand-orange)] hover:underline font-bold cursor-pointer"
									>
										Xóa bộ lọc tìm kiếm
									</button>
								)}
								{onlyShowMissing && (
									<button
										type="button"
										onClick={() => setOnlyShowMissing(false)}
										className="text-xs text-blue-600 hover:underline font-bold cursor-pointer"
									>
										Hiện toàn bộ chương
									</button>
								)}
								{onlyShowDuplicates && (
									<button
										type="button"
										onClick={() => setOnlyShowDuplicates(false)}
										className="text-xs text-amber-600 hover:underline font-bold cursor-pointer"
									>
										Hiện toàn bộ chương
									</button>
								)}
							</div>
						)}
					</div>
				)}
			</div>

			{/* Footer Warning for Selected Duplicates */}
			{selectedDuplicatesInfo.length > 0 && (
				<div className="px-6 py-2.5 bg-amber-500/10 border-t border-amber-500/25 text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs">
					<div className="flex items-center gap-2">
						<AlertTriangle
							size={15}
							className="text-amber-600 dark:text-amber-400 shrink-0"
						/>
						<span>
							<strong>Lưu ý:</strong> Bạn đang chọn{" "}
							<strong>{selectedDuplicatesInfo.length}</strong> số chương có
							nhiều bản dịch (Ví dụ: Ch.{" "}
							{selectedDuplicatesInfo
								.slice(0, 3)
								.map((d: any) => d.chapter)
								.join(", ")}
							{selectedDuplicatesInfo.length > 3 ? "..." : ""}). Khi tải xuống,
							các tệp trùng số chương có thể bị ghi đè.
						</span>
					</div>
					<button
						type="button"
						onClick={handleDeduplicateCurrentSelection}
						className="px-3 py-1 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] shrink-0 transition cursor-pointer shadow-xs whitespace-nowrap"
					>
						Khử trùng lặp phần đã chọn
					</button>
				</div>
			)}
		</>
	);
};
