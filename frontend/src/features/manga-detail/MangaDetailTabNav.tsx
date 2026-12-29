import {
	BookOpen,
	FileText,
	History,
	Image as ImageIcon,
	Info,
	Sparkles,
} from "lucide-react";
import type React from "react";
import { AnimatedTabPill } from "@/components/motion/MotionPrimitives";
import { useMangaDetailContext } from "./MangaDetailContext";

export const MangaDetailTabNav: React.FC = () => {
	const {
		manga,
		activeTab,
		setActiveTab,
		storageChaptersCount,
		reviews,
		coversCount,
		recsCount,
		history,
	} = useMangaDetailContext();
	return (
		<aside className="w-full xl:w-72 shrink-0 xl:sticky xl:top-24 space-y-4">
			<div className="bg-[var(--bg-card)] border border-[var(--border-primary)] rounded-3xl p-4 shadow-sm space-y-2">
				<div className="px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-[var(--text-secondary)] font-spartan">
					Danh mục truyện (Navigation)
				</div>

				<div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-1 gap-1.5">
					{/* Details */}
					<button
						type="button"
						onClick={() => setActiveTab("details")}
						className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
							activeTab === "details"
								? "text-[var(--brand-orange)]"
								: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
						}`}
					>
						{activeTab === "details" && (
							<AnimatedTabPill
								layoutId="manga-detail-nav-pill"
								className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
							/>
						)}
						<div className="relative z-10 flex items-center gap-2.5">
							<Info size={16} />
							<span>Chi tiết & Thông tin</span>
						</div>
					</button>

					{/* Chapters & Storage */}
					<button
						type="button"
						onClick={() => setActiveTab("chapters")}
						className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
							activeTab === "chapters"
								? "text-[var(--brand-orange)]"
								: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
						}`}
					>
						{activeTab === "chapters" && (
							<AnimatedTabPill
								layoutId="manga-detail-nav-pill"
								className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
							/>
						)}
						<div className="relative z-10 flex items-center gap-2.5 truncate">
							<BookOpen size={16} />
							<span>Chapters & Lưu trữ</span>
						</div>
						{storageChaptersCount > 0 && (
							<span className="relative z-10 text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
								{storageChaptersCount}
							</span>
						)}
					</button>

					{/* Panels & Lexis (Golden Accent) */}
					<button
						type="button"
						onClick={() => setActiveTab("panels")}
						className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
							activeTab === "panels"
								? "text-amber-500"
								: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
						}`}
					>
						{activeTab === "panels" && (
							<AnimatedTabPill
								layoutId="manga-detail-nav-pill"
								className="rounded-2xl bg-amber-500/15 border border-amber-500/30 shadow-xs"
							/>
						)}
						<div className="relative z-10 flex items-center gap-2.5">
							<Sparkles
								size={16}
								className={
									activeTab === "panels" ? "text-amber-500" : "text-amber-400"
								}
							/>
							<span>Panel & Hội thoại</span>
						</div>
						<span className="relative z-10 text-[9px] px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-500 font-extrabold font-mono">
							AI
						</span>
					</button>

					{/* Personal Reviews */}
					<button
						type="button"
						onClick={() => setActiveTab("reviews")}
						className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
							activeTab === "reviews"
								? "text-[var(--brand-orange)]"
								: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
						}`}
					>
						{activeTab === "reviews" && (
							<AnimatedTabPill
								layoutId="manga-detail-nav-pill"
								className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
							/>
						)}
						<div className="relative z-10 flex items-center gap-2.5">
							<FileText size={16} />
							<span>Bài đánh giá</span>
						</div>
						{reviews.length > 0 && (
							<span className="relative z-10 text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
								{reviews.length}
							</span>
						)}
					</button>

					{/* Art & Covers */}
					{manga.mangadex_id && (
						<>
							<button
								type="button"
								onClick={() => setActiveTab("art")}
								className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
									activeTab === "art"
										? "text-[var(--brand-orange)]"
										: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
								}`}
							>
								{activeTab === "art" && (
									<AnimatedTabPill
										layoutId="manga-detail-nav-pill"
										className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
									/>
								)}
								<div className="relative z-10 flex items-center gap-2.5">
									<ImageIcon size={16} />
									<span>Art & Bìa truyện</span>
								</div>
								{coversCount > 0 && (
									<span className="relative z-10 text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
										{coversCount}
									</span>
								)}
							</button>

							<button
								type="button"
								onClick={() => setActiveTab("recommendations")}
								className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
									activeTab === "recommendations"
										? "text-[var(--brand-orange)]"
										: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
								}`}
							>
								{activeTab === "recommendations" && (
									<AnimatedTabPill
										layoutId="manga-detail-nav-pill"
										className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
									/>
								)}
								<div className="relative z-10 flex items-center gap-2.5">
									<Sparkles size={16} />
									<span>Truyện tương tự</span>
								</div>
								{recsCount > 0 && (
									<span className="relative z-10 text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
										{recsCount}
									</span>
								)}
							</button>
						</>
					)}

					{/* Logs & Activities */}
					<button
						type="button"
						onClick={() => setActiveTab("logs")}
						className={`relative w-full p-3 rounded-2xl font-bold text-xs flex items-center justify-between transition-colors cursor-pointer text-left ${
							activeTab === "logs"
								? "text-[var(--brand-orange)]"
								: "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-primary)]"
						}`}
					>
						{activeTab === "logs" && (
							<AnimatedTabPill
								layoutId="manga-detail-nav-pill"
								className="rounded-2xl bg-[var(--brand-orange)]/15 border border-[var(--brand-orange)]/30 shadow-xs"
							/>
						)}
						<div className="relative z-10 flex items-center gap-2.5">
							<History size={16} />
							<span>Nhật ký & Hoạt động</span>
						</div>
						{history.length > 0 && (
							<span className="relative z-10 text-[10px] font-mono px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
								{history.length}
							</span>
						)}
					</button>
				</div>
			</div>
		</aside>
	);
};
