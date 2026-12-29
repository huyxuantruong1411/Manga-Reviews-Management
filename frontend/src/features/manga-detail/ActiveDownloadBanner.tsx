import { AlertTriangle, Clock, Download, Layers, Zap } from "lucide-react";
import type React from "react";
import { useMangaDetailContext } from "./MangaDetailContext";

export const ActiveDownloadBanner: React.FC = () => {
	const { activeTask, cancelActiveTask, setDismissedTaskId } =
		useMangaDetailContext();
	return (
		<>
			{/* Download Active Progress Tracker */}
			{activeTask && (
				<div className="p-6 bg-zinc-50/90 dark:bg-zinc-900/90 backdrop-blur-md border border-[var(--border-primary)] rounded-3xl shadow-xl flex flex-col md:flex-row gap-6 items-center transition-all duration-300 relative overflow-hidden">
					{/* Animated glow accent */}
					{!["completed", "failed", "cancelled"].includes(
						activeTask.status,
					) && (
						<div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-orange-400 via-coral-500 to-amber-500 animate-pulse" />
					)}

					{/* Left side: Premium Image Live Preview */}
					{!["completed", "failed", "cancelled"].includes(
						activeTask.status,
					) && (
						<div className="relative w-24 h-36 rounded-2xl overflow-hidden bg-zinc-200 dark:bg-zinc-800 border border-[var(--border-primary)] shadow-md flex-shrink-0 flex items-center justify-center group">
							{activeTask.current_page_preview ? (
								<>
									<img
										src={activeTask.current_page_preview}
										alt="Page preview"
										className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
									/>
									{activeTask.current_page_number && (
										<div className="absolute bottom-2 left-1/2 -translate-x-1/2 bg-zinc-950/80 backdrop-blur-sm text-[10px] font-bold text-white px-2 py-0.5 rounded-full border border-white/10 whitespace-nowrap shadow">
											Page {activeTask.current_page_number}
										</div>
									)}
								</>
							) : (
								<div className="flex flex-col items-center justify-center space-y-2 text-zinc-400 dark:text-zinc-500 p-2 text-center">
									<Download className="animate-bounce" size={24} />
									<span className="text-[10px] font-bold tracking-wider uppercase animate-pulse">
										Waiting...
									</span>
								</div>
							)}
						</div>
					)}

					{/* Right side: Detailed Stats and Progress Bars */}
					<div className="flex-1 space-y-4 w-full">
						<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
							<div>
								<h4 className="font-spartan font-bold text-base text-[var(--text-primary)] flex items-center gap-2">
									<span className="w-2.5 h-2.5 rounded-full bg-[var(--brand-orange)] animate-ping" />
									<span>
										Download Active: {activeTask.status.toUpperCase()}
									</span>
								</h4>
								{activeTask.current_chapter_name ? (
									<p className="text-xs text-[var(--text-secondary)] font-medium mt-1">
										{activeTask.current_chapter_name}
										{activeTask.current_page_number &&
											activeTask.current_page_total && (
												<span className="font-semibold text-[var(--brand-orange)]">
													{" • "}Page {activeTask.current_page_number} of{" "}
													{activeTask.current_page_total}
												</span>
											)}
									</p>
								) : (
									<p className="text-xs text-zinc-400 italic mt-1">
										Starting download process...
									</p>
								)}
							</div>

							<div className="text-right sm:text-right flex-shrink-0">
								<span className="text-sm font-extrabold text-[var(--brand-orange)]">
									{Math.round(activeTask.progress * 100)}%
								</span>
								<span className="text-xs font-bold text-zinc-400 block sm:inline sm:ml-1">
									({activeTask.completed_chapters}/{activeTask.total_chapters}{" "}
									chapters)
								</span>
							</div>
						</div>

						<div className="space-y-2.5">
							{/* Overall Progress Bar */}
							<div className="space-y-1">
								<div className="flex justify-between text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
									<span>Overall Chapter Progress</span>
								</div>
								<div className="w-full bg-zinc-200 dark:bg-zinc-800 h-2.5 rounded-full overflow-hidden shadow-inner border border-zinc-300/10">
									<div
										className="bg-gradient-to-r from-orange-500 to-amber-500 h-full transition-all duration-300 rounded-full"
										style={{ width: `${activeTask.progress * 100}%` }}
									/>
								</div>
							</div>

							{/* Page-by-page progress bar (only show if currently active and page numbers are present) */}
							{!["completed", "failed", "cancelled"].includes(
								activeTask.status,
							) &&
								activeTask.current_page_number &&
								activeTask.current_page_total && (
									<div className="space-y-1 animate-fade-in">
										<div className="flex justify-between text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
											<span>
												Page Progress ({activeTask.current_page_number}/
												{activeTask.current_page_total})
											</span>
										</div>
										<div className="w-full bg-zinc-200 dark:bg-zinc-800 h-1.5 rounded-full overflow-hidden shadow-inner border border-zinc-300/10">
											<div
												className="bg-amber-400 h-full transition-all duration-200 rounded-full"
												style={{
													width: `${(activeTask.current_page_number / activeTask.current_page_total) * 100}%`,
												}}
											/>
										</div>
									</div>
								)}

							{/* Rich Telemetry Chips */}
							{!["completed", "failed", "cancelled"].includes(
								activeTask.status,
							) && (
								<div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] font-semibold text-[var(--text-secondary)]">
									{/* Speed */}
									<div className="px-2.5 py-1 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
										<Zap size={12} className="text-amber-500 shrink-0" />
										<span>
											{activeTask.speed_pages_per_sec != null
												? `${activeTask.speed_pages_per_sec} trang/s`
												: "Đang tính..."}
											{activeTask.speed_mb_per_sec != null &&
												` • ${activeTask.speed_mb_per_sec} MB/s`}
										</span>
									</div>

									{/* Time & ETA */}
									<div className="px-2.5 py-1 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
										<Clock size={12} className="text-emerald-500 shrink-0" />
										<span>
											Đã chạy:{" "}
											{Math.floor((activeTask.elapsed_seconds || 0) / 60)
												.toString()
												.padStart(2, "0")}
											:
											{Math.floor((activeTask.elapsed_seconds || 0) % 60)
												.toString()
												.padStart(2, "0")}
											{activeTask.eta_seconds != null &&
												activeTask.eta_seconds > 0 && (
													<>
														{" "}
														• ETA ~
														{Math.floor(activeTask.eta_seconds / 60)
															.toString()
															.padStart(2, "0")}
														:
														{Math.floor(activeTask.eta_seconds % 60)
															.toString()
															.padStart(2, "0")}
													</>
												)}
										</span>
									</div>

									{/* Remaining Chapters */}
									<div className="px-2.5 py-1 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center gap-1.5">
										<Layers size={12} className="text-indigo-500 shrink-0" />
										<span>
											Còn lại:{" "}
											{activeTask.remaining_chapters ??
												Math.max(
													0,
													activeTask.total_chapters -
														activeTask.completed_chapters,
												)}{" "}
											chapter
										</span>
									</div>

									{/* Current File */}
									{activeTask.current_filename && (
										<div className="px-2.5 py-1 rounded-xl bg-zinc-200/50 dark:bg-zinc-800/50 border border-[var(--border-primary)] text-zinc-500 dark:text-zinc-400 font-mono text-[10px]">
											{activeTask.current_filename}
										</div>
									)}
								</div>
							)}
						</div>

						{activeTask.error_message && (
							<div className="p-3 bg-red-500/10 border border-red-500/20 text-red-500 rounded-xl text-xs font-semibold flex items-center gap-2">
								<AlertTriangle size={14} />
								<span>{activeTask.error_message}</span>
							</div>
						)}
					</div>

					{/* Action button: Cancel or Dismiss */}
					{!["completed", "failed", "cancelled"].includes(activeTask.status) ? (
						<button
							onClick={cancelActiveTask}
							className="w-full md:w-auto px-5 py-2.5 bg-zinc-100 hover:bg-red-50 dark:bg-zinc-800/60 dark:hover:bg-red-950/20 border border-zinc-200 dark:border-zinc-700 hover:border-red-500/20 text-zinc-700 dark:text-zinc-300 hover:text-red-500 dark:hover:text-red-400 font-bold text-xs rounded-xl transition duration-150 shadow-sm flex-shrink-0"
						>
							Cancel Download
						</button>
					) : (
						<button
							onClick={() => setDismissedTaskId(activeTask._id)}
							className="w-full md:w-auto px-5 py-2.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700 border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 font-bold text-xs rounded-xl transition duration-150 shadow-sm flex-shrink-0"
						>
							Dismiss
						</button>
					)}
				</div>
			)}
		</>
	);
};
