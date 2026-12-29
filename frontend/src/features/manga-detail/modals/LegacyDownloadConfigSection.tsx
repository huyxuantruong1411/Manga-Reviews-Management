import {
	AlertTriangle,
	Check,
	Database,
	FolderPlus,
	Globe,
	Info,
	Layers,
	Loader2,
	Plus,
	Sparkles,
} from "lucide-react";
import type React from "react";
import { useMangaDetailContext } from "../MangaDetailContext";

export const LegacyDownloadConfigSection: React.FC = () => {
	const {
		languages,
		selectedLang,
		setSelectedLang,
		fetchChapters,
		uniqueGroups,
		selectedGroups,
		handleSelectAllGroups,
		handleToggleGroup,
		saveToDisk,
		setSaveToDisk,
		chapters,
		customPath,
		handlePathChange,
		setIsTitleModalOpen,
		handleVerifyPath,
		verifying,
		verifyResult,
		setVerifyResult,
	} = useMangaDetailContext();
	return (
		<>
			{/* Group 1: Source & Translation */}
			<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-4">
				<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
					<Globe size={15} />
					<span>Ngôn ngữ & Nhóm dịch (Source & Translation)</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					{/* Language Selector */}
					<div>
						<label className="block text-xs font-semibold text-[var(--text-secondary)] uppercase mb-2">
							Ngôn ngữ (Language)
						</label>
						{languages.length > 0 ? (
							<div className="flex flex-wrap gap-2">
								{languages.map((lang: any) => {
									const isSelected = selectedLang === lang;
									return (
										<button
											key={lang}
											type="button"
											onClick={() => {
												setSelectedLang(lang);
												fetchChapters(lang);
											}}
											className={`px-3.5 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 ${
												isSelected
													? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground shadow-sm ring-2 ring-[var(--brand-orange)]/30"
													: "bg-[var(--bg-primary)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400 hover:text-[var(--text-primary)]"
											}`}
										>
											<span>{lang.toUpperCase()}</span>
										</button>
									);
								})}
							</div>
						) : (
							<span className="text-xs text-zinc-400 italic">
								Đang tải danh sách ngôn ngữ...
							</span>
						)}
					</div>

					{/* Group Selector */}
					<div>
						<div className="flex items-center justify-between mb-2">
							<label className="text-xs font-semibold text-[var(--text-secondary)] uppercase">
								Nhóm dịch & Bộ lọc gộp (Scanlation Groups & Merge)
							</label>
							{uniqueGroups.length > 1 && (
								<div className="flex items-center gap-2 text-[11px]">
									<button
										type="button"
										onClick={handleSelectAllGroups}
										className={`font-semibold transition cursor-pointer hover:underline ${
											selectedGroups.includes("all")
												? "text-[var(--brand-orange)] font-bold"
												: "text-zinc-400 hover:text-[var(--text-primary)]"
										}`}
									>
										Chọn tất cả
									</button>
									<span className="text-zinc-400">·</span>
									<span className="text-zinc-400">
										{uniqueGroups.length} nhóm khả dụng
									</span>
								</div>
							)}
						</div>

						{uniqueGroups.length > 1 ? (
							<div className="flex flex-wrap gap-2 max-h-32 overflow-y-auto pr-1">
								{/* Option: Merge All Groups */}
								<button
									type="button"
									onClick={handleSelectAllGroups}
									className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 shadow-xs ${
										selectedGroups.includes("all")
											? "bg-[var(--brand-orange)] border-[var(--brand-orange)] text-primary-foreground shadow-sm ring-2 ring-[var(--brand-orange)]/30"
											: "bg-[var(--bg-primary)] border-[var(--border-primary)] text-[var(--text-secondary)] hover:border-zinc-400 hover:text-[var(--text-primary)]"
									}`}
									title="Gộp toàn bộ bản dịch của tất cả các nhóm dịch để hoàn thiện danh sách chương"
								>
									<Sparkles
										size={13}
										className={
											selectedGroups.includes("all")
												? "text-amber-200"
												: "text-[var(--brand-orange)]"
										}
									/>
									<span>Tất cả nhóm dịch (Gộp bản dịch)</span>
									<span
										className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ml-0.5 ${
											selectedGroups.includes("all")
												? "bg-white/20 text-white"
												: "bg-zinc-500/10 text-zinc-500"
										}`}
									>
										{chapters.length} chap
									</span>
								</button>

								{/* Individual Groups */}
								{uniqueGroups.map((group: any) => {
									const isSelected =
										selectedGroups.includes("all") ||
										selectedGroups.includes(group.id);
									const isExplicitSingle =
										!selectedGroups.includes("all") &&
										selectedGroups.includes(group.id);

									return (
										<button
											key={group.id}
											type="button"
											onClick={() => handleToggleGroup(group.id)}
											className={`px-3 py-1.5 text-xs font-bold rounded-xl border transition-all cursor-pointer flex items-center gap-1.5 truncate max-w-full ${
												isExplicitSingle
													? "bg-amber-600 border-amber-600 text-white shadow-sm ring-2 ring-amber-500/30"
													: isSelected && selectedGroups.includes("all")
														? "bg-[var(--bg-primary)] border-zinc-300 dark:border-zinc-700 text-[var(--text-primary)] hover:border-[var(--brand-orange)]"
														: "bg-[var(--bg-primary)] border-[var(--border-primary)] text-zinc-400 hover:border-zinc-400 opacity-60 hover:opacity-100"
											}`}
											title={`${group.name} (${group.count} chương)`}
										>
											{isExplicitSingle && (
												<Check size={12} className="stroke-[3]" />
											)}
											<span className="truncate">{group.name}</span>
											<span
												className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold shrink-0 ${
													isExplicitSingle
														? "bg-white/20 text-white"
														: "bg-zinc-500/10 text-zinc-500"
												}`}
											>
												{group.count}
											</span>
										</button>
									);
								})}
							</div>
						) : (
							<div className="text-xs text-[var(--text-secondary)] py-1 font-medium flex items-center gap-2">
								<span className="px-2.5 py-1 rounded-lg bg-[var(--bg-primary)] border border-[var(--border-primary)] font-bold text-[var(--text-primary)]">
									{uniqueGroups[0]?.name || "Mặc định (Default)"}
								</span>
								<span className="text-zinc-400 text-[11px]">
									({chapters.length} chương khả dụng)
								</span>
							</div>
						)}
					</div>
				</div>
			</div>

			{/* Group 2: Storage Destination & Save to Disk Option */}
			<div className="bg-zinc-500/5 dark:bg-zinc-900/40 border border-[var(--border-primary)] rounded-2xl p-4.5 space-y-4">
				<div className="flex items-center space-x-2 text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider">
					<Layers size={15} />
					<span>Điểm đến lưu trữ & Sao lưu (Storage & Backup)</span>
				</div>

				{/* Default System Storage Banner */}
				<div className="p-4 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
					<div className="flex items-start sm:items-center space-x-3.5 min-w-0">
						<div className="p-2.5 rounded-2xl bg-[var(--brand-orange)]/10 text-[var(--brand-orange)] shrink-0">
							<Database size={20} />
						</div>
						<div className="min-w-0">
							<div className="flex items-center gap-2 flex-wrap">
								<span className="text-sm font-bold text-[var(--text-primary)]">
									Lưu trữ System Storage
								</span>
								<span className="px-2 py-0.5 rounded-full bg-[var(--brand-orange)]/10 border border-[var(--brand-orange)]/20 text-[var(--brand-orange)] font-bold text-[10px] uppercase tracking-wider">
									Mặc định
								</span>
							</div>
							<p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
								Hệ thống tự động lưu trữ, lập chỉ mục và quản lý để bạn có thể
								đọc trực tiếp bất cứ lúc nào.
							</p>
						</div>
					</div>

					{/* Sẵn sàng badge - with shrink-0 and whitespace-nowrap to guarantee NO text wrapping */}
					<div className="shrink-0 self-start sm:self-center flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-600 dark:text-emerald-400 font-bold text-xs whitespace-nowrap shadow-xs">
						<span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
						<span>Sẵn sàng lưu trữ</span>
					</div>
				</div>

				{/* External Folder Backup Option */}
				<div className="p-4 bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-2xl space-y-3.5">
					<label className="flex items-start sm:items-center space-x-3 cursor-pointer select-none">
						<input
							type="checkbox"
							checked={saveToDisk}
							onChange={(e) => setSaveToDisk(e.target.checked)}
							className="w-4 h-4 rounded text-[var(--brand-orange)] focus:ring-[var(--brand-orange)] cursor-pointer mt-0.5 sm:mt-0"
						/>
						<div className="min-w-0">
							<span className="text-xs font-bold text-[var(--text-primary)] block sm:inline">
								Tải thêm một bản sao lưu ra thư mục ổ đĩa trên máy tính
							</span>
							<span className="text-[11px] text-[var(--text-secondary)] ml-0 sm:ml-1.5 block sm:inline">
								(Duplicate to external folder)
							</span>
						</div>
					</label>

					{saveToDisk && (
						<div className="pt-3 border-t border-[var(--border-primary)] space-y-3 animate-in fade-in duration-200">
							<div className="flex items-center justify-between">
								<label className="text-xs font-bold text-[var(--brand-orange)] uppercase tracking-wider flex items-center space-x-1.5">
									<FolderPlus size={14} />
									<span>Download Destination Path</span>
								</label>
								<span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[var(--brand-orange)]/10 text-[var(--brand-orange)] border border-[var(--brand-orange)]/15">
									Editable Base Path
								</span>
							</div>

							<div className="flex flex-wrap gap-2">
								<input
									type="text"
									value={customPath}
									onChange={(e) => {
										handlePathChange(e.target.value);
										setVerifyResult(null);
									}}
									placeholder="e.g. C:\Downloads\Manga"
									className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-xl border border-[var(--border-primary)] focus:border-[var(--brand-orange)] bg-[var(--bg-primary)] text-[var(--text-primary)] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[var(--brand-orange)]/30 transition shadow-sm"
								/>
								<button
									type="button"
									onClick={handleVerifyPath}
									disabled={verifying || !customPath.trim()}
									className="px-4 py-2.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-750 border border-zinc-200 dark:border-zinc-700 rounded-xl text-xs font-bold text-[var(--text-primary)] shadow-sm hover:shadow transition flex items-center space-x-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
								>
									{verifying ? (
										<Loader2 size={14} className="animate-spin" />
									) : (
										<Check size={14} />
									)}
									<span>Verify Path</span>
								</button>
								<button
									type="button"
									onClick={() => {
										setIsTitleModalOpen(true);
										setVerifyResult(null);
									}}
									title="Select and append manga title or alternative title as subfolder"
									className="px-4 py-2.5 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] border border-[var(--brand-orange)] rounded-xl text-xs font-bold text-primary-foreground shadow-sm hover:shadow transition flex items-center space-x-1.5 whitespace-nowrap cursor-pointer"
								>
									<Plus size={14} className="stroke-[3]" />
									<span>Append Title</span>
								</button>
							</div>

							{verifyResult && (
								<div
									className={`p-3 rounded-xl text-xs font-semibold flex items-start space-x-2 border animate-in fade-in duration-200 ${
										verifyResult.writable
											? verifyResult.exists
												? "bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400"
												: "bg-blue-500/10 border-blue-500/20 text-blue-600 dark:text-blue-400"
											: "bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400"
									}`}
								>
									{verifyResult.writable ? (
										verifyResult.exists ? (
											<Check size={14} className="shrink-0 mt-0.5" />
										) : (
											<Info size={14} className="shrink-0 mt-0.5" />
										)
									) : (
										<AlertTriangle size={14} className="shrink-0 mt-0.5" />
									)}
									<span className="leading-relaxed">
										{verifyResult.message}
									</span>
								</div>
							)}

							<div className="flex items-start space-x-1.5 text-xs text-[var(--text-secondary)]">
								<Info
									size={14}
									className="text-[var(--brand-orange)] shrink-0 mt-0.5"
								/>
								<span>
									Đường dẫn này được khởi tạo từ cấu hình mặc định. Bạn có thể
									chỉnh sửa trực tiếp. Nhấn <strong>Append Title</strong> để
									thêm tên manga vào thư mục con.
								</span>
							</div>
						</div>
					)}
				</div>
			</div>
		</>
	);
};
