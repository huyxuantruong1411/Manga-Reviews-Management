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
import { Badge } from "@/components/ui/badge";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMangaDetailContext } from "./MangaDetailContext";
import type { MangaDetailTabKey } from "./types";

interface TabItemDef {
	value: MangaDetailTabKey;
	label: string;
	icon: React.FC<{ size?: number; className?: string }>;
	count?: number;
	accent?: "ai";
	requiresDex?: boolean;
}

export const MangaDetailTabNav: React.FC = () => {
	const {
		manga,
		activeTab,
		storageChaptersCount,
		reviews,
		coversCount,
		recsCount,
		history,
	} = useMangaDetailContext();

	const tabs: TabItemDef[] = [
		{ value: "details", label: "Chi tiết & Thông tin", icon: Info },
		{
			value: "chapters",
			label: "Chapters & Lưu trữ",
			icon: BookOpen,
			count: storageChaptersCount,
		},
		{
			value: "panels",
			label: "Panel & Hội thoại",
			icon: Sparkles,
			accent: "ai",
		},
		{
			value: "reviews",
			label: "Bài đánh giá",
			icon: FileText,
			count: reviews.length,
		},
		{
			value: "art",
			label: "Art & Bìa truyện",
			icon: ImageIcon,
			count: coversCount,
			requiresDex: true,
		},
		{
			value: "recommendations",
			label: "Truyện tương tự",
			icon: Sparkles,
			count: recsCount,
			requiresDex: true,
		},
		{
			value: "logs",
			label: "Nhật ký & Hoạt động",
			icon: History,
			count: history.length,
		},
	];

	const visibleTabs = tabs.filter((t) => !t.requiresDex || manga.mangadex_id);

	return (
		<aside className="order-first w-full shrink-0 sticky top-16 z-sticky xl:order-last xl:top-24 xl:w-72 space-y-4">
			<div className="bg-card/95 backdrop-blur-md border border-border rounded-2xl xl:rounded-3xl p-2 xl:p-4 shadow-sm xl:space-y-2">
				<div className="hidden xl:block px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
					Danh mục truyện
				</div>

				<TabsList
					aria-label="Danh mục trang chi tiết manga"
					className="flex h-auto w-full flex-row overflow-x-auto xl:grid xl:grid-cols-1 gap-1.5 bg-transparent p-0"
				>
					{visibleTabs.map((tab) => {
						const Icon = tab.icon;
						const isActive = activeTab === tab.value;
						const isAi = tab.accent === "ai";
						return (
							<TabsTrigger
								key={tab.value}
								value={tab.value}
								className={
									isActive
										? isAi
											? "relative w-full justify-between rounded-2xl border-0 bg-transparent p-3 text-xs font-bold text-foreground shadow-none after:hidden data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
											: "relative w-full justify-between rounded-2xl border-0 bg-transparent p-3 text-xs font-bold text-foreground shadow-none after:hidden data-active:bg-transparent data-active:text-foreground data-active:shadow-none"
										: "relative w-full justify-between rounded-2xl border-0 bg-transparent p-3 text-xs font-bold text-muted-foreground shadow-none after:hidden hover:bg-muted/60 hover:text-foreground"
								}
							>
								{isActive && (
									<AnimatedTabPill
										layoutId="manga-detail-nav-pill"
										className={
											isAi
												? "rounded-2xl border border-amber-500/40 bg-amber-500/12 shadow-xs"
												: "rounded-2xl border border-primary/40 bg-primary/10 shadow-xs"
										}
									/>
								)}
								<span className="relative z-10 flex min-w-0 items-center gap-2.5 truncate">
									<Icon
										size={16}
										className={
											isAi
												? isActive
													? "shrink-0 text-amber-500"
													: "shrink-0 text-amber-400"
												: "shrink-0"
										}
									/>
									<span className="truncate">{tab.label}</span>
								</span>
								{isAi ? (
									<Badge
										variant="outline"
										className="relative z-10 border-amber-500/40 bg-amber-500/10 px-1.5 py-0 font-mono text-2xs font-extrabold text-amber-800 dark:text-amber-300"
									>
										AI
									</Badge>
								) : tab.count && tab.count > 0 ? (
									<Badge
										variant="secondary"
										className="relative z-10 px-2 py-0 font-mono text-xs tabular-nums"
									>
										{tab.count}
									</Badge>
								) : null}
							</TabsTrigger>
						);
					})}
				</TabsList>
			</div>
		</aside>
	);
};
