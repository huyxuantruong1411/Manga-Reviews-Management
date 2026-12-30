import { Check } from "lucide-react";
import type React from "react";
import { useLayoutEffect } from "react";
import { useMangaDetailContext } from "../MangaDetailContext";

export const SyncProgressModal: React.FC = () => {
	const {
		isSyncModalOpen,
		setIsSyncModalOpen,
		syncSteps,
		syncStats,
		syncLogs,
		syncProgress,
		syncStatusMsg,
	} = useMangaDetailContext();
	const isSyncRunning = Object.values(syncSteps).includes("running");

	useLayoutEffect(() => {
		if (!isSyncModalOpen) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Escape" || e.defaultPrevented || isSyncRunning) return;
			const openDialogs = document.querySelectorAll(
				'[role="dialog"], [role="alertdialog"]',
			);
			for (const d of openDialogs) {
				if (d.getAttribute("data-testid") !== "sync-progress-modal") return;
			}
			e.preventDefault();
			e.stopPropagation();
			setIsSyncModalOpen(false);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isSyncModalOpen, isSyncRunning, setIsSyncModalOpen]);

	return (
		<>
			{/* SYNC PROGRESS MODAL */}
			{isSyncModalOpen && (
				<div
					role="dialog"
					aria-modal="true"
					aria-label="MangaDex Sync Manager"
					data-testid="sync-progress-modal"
					className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
				>
					<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl w-full max-w-md p-6 space-y-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
						<div className="text-center">
							<h3 className="text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
								MangaDex Sync Manager
							</h3>
							<p className="text-xs text-[var(--text-secondary)] mt-1">
								Synchronizing files and API metadata
							</p>
						</div>

						{/* Stepper progress */}
						<div className="space-y-3">
							{/* Step 1 */}
							<div className="flex items-center justify-between p-3 border border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]">
								<div className="flex items-center gap-3">
									<div
										className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs ${
											syncSteps.metadata === "completed"
												? "bg-green-500 text-white"
												: syncSteps.metadata === "running"
													? "bg-[var(--brand-orange)] text-primary-foreground animate-pulse"
													: syncSteps.metadata === "failed"
														? "bg-red-500 text-white"
														: "bg-zinc-200 dark:bg-zinc-800 text-zinc-400"
										}`}
									>
										{syncSteps.metadata === "completed" ? (
											<Check size={14} />
										) : (
											"1"
										)}
									</div>
									<div>
										<span className="text-xs font-bold block text-[var(--text-primary)]">
											Metadata & Details
										</span>
										<span className="text-[10px] text-[var(--text-secondary)]">
											Main info, tags, and creators
										</span>
									</div>
								</div>
								<span
									className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
										syncSteps.metadata === "completed"
											? "bg-green-50 dark:bg-green-950/20 text-green-600"
											: syncSteps.metadata === "running"
												? "bg-orange-50 dark:bg-orange-950/20 text-[var(--brand-orange)]"
												: syncSteps.metadata === "failed"
													? "bg-red-50 dark:bg-red-950/20 text-red-500"
													: "text-zinc-400"
									}`}
								>
									{syncSteps.metadata}
								</span>
							</div>

							{/* Step 2 */}
							<div className="flex items-center justify-between p-3 border border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]">
								<div className="flex items-center gap-3">
									<div
										className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs ${
											syncSteps.covers === "completed"
												? "bg-green-500 text-white"
												: syncSteps.covers === "running"
													? "bg-[var(--brand-orange)] text-primary-foreground animate-pulse"
													: syncSteps.covers === "failed"
														? "bg-red-500 text-white"
														: "bg-zinc-200 dark:bg-zinc-800 text-zinc-400"
										}`}
									>
										{syncSteps.covers === "completed" ? (
											<Check size={14} />
										) : (
											"2"
										)}
									</div>
									<div>
										<span className="text-xs font-bold block text-[var(--text-primary)]">
											Cover Art Gallery
										</span>
										<span className="text-[10px] text-[var(--text-secondary)]">
											{syncSteps.covers === "completed"
												? `Downloaded ${syncStats.coversSynced} covers`
												: "Download all versions"}
										</span>
									</div>
								</div>
								<span
									className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
										syncSteps.covers === "completed"
											? "bg-green-50 dark:bg-green-950/20 text-green-600"
											: syncSteps.covers === "running"
												? "bg-orange-50 dark:bg-orange-950/20 text-[var(--brand-orange)]"
												: syncSteps.covers === "failed"
													? "bg-red-50 dark:bg-red-950/20 text-red-500"
													: "text-zinc-400"
									}`}
								>
									{syncSteps.covers}
								</span>
							</div>

							{/* Step 3 */}
							<div className="flex items-center justify-between p-3 border border-[var(--border-primary)] rounded-2xl bg-[var(--bg-primary)]">
								<div className="flex items-center gap-3">
									<div
										className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs ${
											syncSteps.recommendations === "completed"
												? "bg-green-500 text-white"
												: syncSteps.recommendations === "running"
													? "bg-[var(--brand-orange)] text-primary-foreground animate-pulse"
													: syncSteps.recommendations === "failed"
														? "bg-red-500 text-white"
														: "bg-zinc-200 dark:bg-zinc-800 text-zinc-400"
										}`}
									>
										{syncSteps.recommendations === "completed" ? (
											<Check size={14} />
										) : (
											"3"
										)}
									</div>
									<div>
										<span className="text-xs font-bold block text-[var(--text-primary)]">
											User Recommendations
										</span>
										<span className="text-[10px] text-[var(--text-secondary)]">
											{syncSteps.recommendations === "completed"
												? `Found ${syncStats.recsSynced} similar titles`
												: "Similar readings cache"}
										</span>
									</div>
								</div>
								<span
									className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded ${
										syncSteps.recommendations === "completed"
											? "bg-green-50 dark:bg-green-950/20 text-green-600"
											: syncSteps.recommendations === "running"
												? "bg-orange-50 dark:bg-orange-950/20 text-[var(--brand-orange)]"
												: syncSteps.recommendations === "failed"
													? "bg-red-50 dark:bg-red-950/20 text-red-500"
													: "text-zinc-400"
									}`}
								>
									{syncSteps.recommendations}
								</span>
							</div>
						</div>

						{/* Terminal log console */}
						<div className="space-y-1">
							<span className="text-[10px] uppercase font-bold tracking-wider text-zinc-400">
								Sync Execution Logs
							</span>
							<div className="h-40 bg-zinc-950 text-green-400 font-mono text-[10px] p-3 rounded-2xl overflow-y-auto border border-zinc-900 space-y-1 scrollbar-thin scrollbar-thumb-zinc-850">
								{syncLogs.length === 0 ? (
									<span className="text-zinc-500 italic">
										No logs generated yet...
									</span>
								) : (
									syncLogs.map((log: any, idx: number) => (
										<div
											key={idx}
											className="leading-normal whitespace-pre-wrap"
										>
											{log}
										</div>
									))
								)}
							</div>
						</div>

						{/* Overall progress bar */}
						<div className="space-y-1">
							<div className="flex justify-between text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
								<span>Overall Progress</span>
								<span className="text-[var(--brand-orange)]">
									{syncProgress}%
								</span>
							</div>
							<div className="w-full bg-zinc-200 dark:bg-zinc-800 h-2 rounded-full overflow-hidden border border-zinc-200 dark:border-zinc-700">
								<div
									className="bg-gradient-to-r from-orange-500 to-amber-500 h-full transition-all duration-300 rounded-full"
									style={{ width: `${syncProgress}%` }}
								/>
							</div>
						</div>

						{/* Status updates */}
						<div className="p-3 bg-[var(--bg-primary)] border border-[var(--border-primary)] rounded-2xl text-center space-y-1">
							<span className="text-[10px] uppercase font-bold tracking-wider text-[var(--brand-orange)]">
								Status Feed
							</span>
							<p className="text-xs font-semibold text-[var(--text-primary)] leading-normal">
								{syncStatusMsg}
							</p>
						</div>

						{/* Buttons */}
						<div className="flex justify-end pt-2">
							<button
								disabled={Object.values(syncSteps).includes("running")}
								onClick={() => setIsSyncModalOpen(false)}
								className="px-6 py-2.5 bg-[var(--brand-orange)] hover:bg-[var(--brand-coral)] text-primary-foreground font-bold text-xs rounded-xl shadow-lg transition cursor-pointer disabled:opacity-50"
							>
								Done
							</button>
						</div>
					</div>
				</div>
			)}
		</>
	);
};
