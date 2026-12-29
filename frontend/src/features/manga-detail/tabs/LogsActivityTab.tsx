import { ArrowRight, Filter, History, Search } from "lucide-react";
import type React from "react";
import { PaginationBar } from "../../../components/ui/PaginationBar";
import {
	formatHistoryValue,
	formatLogTimestamp,
	getActionBadge,
} from "../historyFormatters";
import { useMangaDetailContext } from "../MangaDetailContext";

export const LogsActivityTab: React.FC = () => {
	const {
		filteredHistory,
		history,
		activeTab,
		historySearch,
		setHistorySearch,
		historyActionFilter,
		setHistoryActionFilter,
		historyActionOptions,
		historySortOrder,
		setHistorySortOrder,
		paginatedHistory,
		safeHistoryPage,
		historyPageSize,
		setHistoryPage,
		setHistoryPageSize,
	} = useMangaDetailContext();
	return (
		<>
			{activeTab === "logs" && (
				<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-6 shadow-sm space-y-6">
					<div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[var(--border-primary)]/60 pb-4">
						<div>
							<h3 className="text-lg font-bold flex items-center space-x-2 text-[var(--text-primary)]">
								<History size={20} className="text-[var(--brand-orange)]" />
								<span>
									Review & Metadata Activity History ({filteredHistory.length}
									{filteredHistory.length !== history.length
										? ` / ${history.length}`
										: ""}
									)
								</span>
							</h3>
							<p className="text-xs text-[var(--text-secondary)] mt-1">
								Toàn bộ lịch sử các lần chỉnh sửa, cập nhật metadata và nhật ký
								hoạt động của manga
							</p>
						</div>

						{history.length > 0 && (
							<div className="flex flex-wrap items-center gap-2">
								<div className="relative min-w-[200px] flex-1 sm:flex-initial">
									<Search
										size={14}
										className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-secondary)] pointer-events-none"
									/>
									<input
										type="text"
										value={historySearch}
										onChange={(e) => setHistorySearch(e.target.value)}
										placeholder="Tìm action, trường, ghi chú..."
										aria-label="Tìm kiếm lịch sử hoạt động"
										className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-primary)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-orange)]"
									/>
								</div>

								<div className="flex items-center gap-1.5">
									<Filter size={13} className="text-[var(--text-secondary)]" />
									<select
										value={historyActionFilter}
										onChange={(e) => setHistoryActionFilter(e.target.value)}
										aria-label="Lọc theo loại hành động"
										className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-primary)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--brand-orange)] cursor-pointer"
									>
										<option value="all">Tất cả hành động</option>
										{historyActionOptions.map((action: any) => (
											<option key={action} value={action}>
												{action}
											</option>
										))}
									</select>
								</div>

								<button
									type="button"
									onClick={() =>
										setHistorySortOrder((prev: any) =>
											prev === "desc" ? "asc" : "desc",
										)
									}
									className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-primary)] border border-[var(--border-primary)] hover:border-zinc-400 dark:hover:border-zinc-600 text-xs font-medium text-[var(--text-primary)] transition cursor-pointer"
									title="Đổi thứ tự thời gian"
								>
									{historySortOrder === "desc" ? "Mới nhất" : "Cũ nhất"}
								</button>

								{(historySearch || historyActionFilter !== "all") && (
									<button
										type="button"
										onClick={() => {
											setHistorySearch("");
											setHistoryActionFilter("all");
										}}
										className="px-2.5 py-1.5 rounded-xl border border-[var(--border-primary)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition cursor-pointer"
									>
										Xóa lọc
									</button>
								)}
							</div>
						)}
					</div>

					{paginatedHistory.length > 0 ? (
						<div className="space-y-6">
							<div className="relative border-l-2 border-zinc-200 dark:border-zinc-800/80 pl-6 space-y-6 ml-3">
								{paginatedHistory.map((log: any) => {
									const badge = getActionBadge(log.action);
									const formattedOld = formatHistoryValue(
										log.field,
										log.old_value,
									);
									const formattedNew = formatHistoryValue(
										log.field,
										log.new_value,
									);
									const hasDiff =
										(log.old_value !== null &&
											log.old_value !== undefined &&
											log.old_value !== "") ||
										(log.new_value !== null &&
											log.new_value !== undefined &&
											log.new_value !== "");
									const isDiffMeaningful =
										hasDiff && formattedOld !== formattedNew;

									return (
										<div key={log._id} className="relative group">
											{/* Circle marker */}
											<div className="absolute -left-[31px] top-1.5 w-3.5 h-3.5 rounded-full border-2 border-white dark:border-[var(--bg-card)] bg-[var(--brand-orange)] shadow-sm group-hover:scale-125 transition-transform" />

											<div className="space-y-2 bg-[var(--bg-primary)] p-4 rounded-2xl border border-[var(--border-primary)] shadow-sm hover:border-zinc-400 dark:hover:border-zinc-700 transition">
												{/* Header: Action badge & Timestamp */}
												<div className="flex items-center justify-between gap-2 flex-wrap">
													<div className="flex items-center gap-2 flex-wrap">
														<span
															className={`px-2.5 py-0.5 text-xs font-bold rounded-lg border ${badge.bg}`}
														>
															{badge.label}
														</span>
														{log.field && (
															<span className="text-xs text-[var(--text-secondary)]">
																on{" "}
																<code className="px-1.5 py-0.5 bg-zinc-200/70 dark:bg-zinc-800 text-[var(--text-primary)] rounded font-mono text-[11px]">
																	{log.field}
																</code>
															</span>
														)}
													</div>
													<span className="text-xs text-[var(--text-secondary)] font-medium">
														{formatLogTimestamp(log.timestamp)}
													</span>
												</div>

												{/* Diff changes if meaningful */}
												{isDiffMeaningful && (
													<div className="mt-2 p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-[var(--border-primary)] text-xs font-mono flex items-center gap-3 flex-wrap">
														<span
															className="text-rose-500 line-through max-w-sm truncate"
															title={formattedOld}
														>
															{formattedOld || "(empty)"}
														</span>
														<ArrowRight
															size={14}
															className="text-zinc-400 shrink-0"
														/>
														<span
															className="text-emerald-500 font-semibold max-w-sm truncate"
															title={formattedNew}
														>
															{formattedNew || "(empty)"}
														</span>
													</div>
												)}

												{/* Note / Details */}
												{log.note && (
													<p className="text-xs text-[var(--text-secondary)] pt-1 leading-relaxed">
														<span className="font-bold text-[var(--text-primary)]">
															Details:{" "}
														</span>
														{log.note}
													</p>
												)}
											</div>
										</div>
									);
								})}
							</div>

							<PaginationBar
								currentPage={safeHistoryPage}
								totalItems={filteredHistory.length}
								pageSize={historyPageSize}
								onPageChange={setHistoryPage}
								onPageSizeChange={(size) => {
									setHistoryPageSize(size);
									setHistoryPage(1);
								}}
								pageSizeOptions={[10, 15, 30, 50]}
								itemLabel="nhật ký"
							/>
						</div>
					) : (
						<div className="py-12 text-center text-xs text-[var(--text-secondary)] border-2 border-dashed border-[var(--border-primary)] rounded-2xl">
							{history.length === 0
								? "Chưa có bản ghi hoạt động nào."
								: "Không tìm thấy bản ghi phù hợp với bộ lọc."}
						</div>
					)}
				</div>
			)}
		</>
	);
};
