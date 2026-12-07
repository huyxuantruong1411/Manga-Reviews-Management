import {
	ChevronDown,
	ChevronRight,
	ChevronUp,
	Compass,
	HelpCircle,
	X,
} from "lucide-react";
import type React from "react";
import { memo } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
	FLOW_STEPS_ORDER,
	type GuideTabKey,
	TAB_GUIDE_META,
} from "./guideContent";
import { HelpPin } from "./HelpPin";

interface TabGuideBannerProps {
	activeTab: GuideTabKey;
	hintsEnabled: boolean;
	collapsed: boolean;
	onToggleCollapse: () => void;
	onDisableHints: () => void;
	onNavigateTab: (tab: GuideTabKey, sub?: string | null) => void;
	onStartTabTour: () => void;
}

export const TabGuideBanner: React.FC<TabGuideBannerProps> = memo(
	({
		activeTab,
		hintsEnabled,
		collapsed,
		onToggleCollapse,
		onDisableHints,
		onNavigateTab,
		onStartTabTour,
	}) => {
		if (!hintsEnabled) return null;

		const meta = TAB_GUIDE_META[activeTab];

		if (collapsed) {
			return (
				<div
					data-testid="tab-guide-banner"
					className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-brand-orange/40 bg-brand-orange/5 px-3 py-1.5 text-xs"
				>
					<div className="flex items-center gap-2 text-foreground">
						<HelpCircle
							className="h-3.5 w-3.5 text-brand-orange shrink-0"
							aria-hidden="true"
						/>
						<span className="font-medium">
							Gợi ý bước {meta.stepNumber}/8 ({meta.shortLabel}) đang thu gọn
						</span>
					</div>
					<div className="flex items-center gap-1.5">
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs"
							onClick={onStartTabTour}
						>
							<Compass className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
							Tour tab này
						</Button>
						<Button
							type="button"
							size="sm"
							variant="outline"
							className="h-7 px-2 text-xs"
							onClick={onToggleCollapse}
						>
							<ChevronDown className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
							Mở rộng
						</Button>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							className="h-7 px-2 text-xs"
							onClick={onDisableHints}
							aria-label="Tắt gợi ý trên giao diện"
						>
							<X className="h-3.5 w-3.5" aria-hidden="true" />
						</Button>
					</div>
				</div>
			);
		}

		return (
			<Card
				data-testid="tab-guide-banner"
				className="border-brand-orange/40 bg-brand-orange/5"
			>
				<CardContent className="p-3.5 space-y-2.5 text-xs">
					{/* Mini interactive workflow strip */}
					<div className="flex flex-wrap items-center justify-between gap-2">
						<nav
							className="flex flex-wrap items-center gap-1"
							aria-label="Sơ đồ luồng 8 bước Phòng đặc trưng"
						>
							{FLOW_STEPS_ORDER.map((step, idx) => {
								const isCurrent = step.tab === activeTab;
								return (
									<div key={step.tab} className="flex items-center gap-1">
										<button
											type="button"
											onClick={() => onNavigateTab(step.tab, null)}
											aria-current={isCurrent ? "step" : undefined}
											className={`inline-flex min-h-7 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
												isCurrent
													? "cursor-default border-brand-orange bg-background font-semibold text-foreground shadow-2xs"
													: "cursor-pointer border-transparent text-foreground/80 hover:border-border hover:bg-background/80 hover:text-foreground"
											}`}
										>
											<span>{step.stepNumber}.</span>
											<span>{step.shortLabel}</span>
										</button>
										{idx < FLOW_STEPS_ORDER.length - 1 && (
											<ChevronRight
												className="h-3 w-3 text-foreground/50 shrink-0"
												aria-hidden="true"
											/>
										)}
									</div>
								);
							})}
						</nav>

						<div className="flex flex-wrap items-center gap-1.5">
							<Button
								type="button"
								size="sm"
								variant="outline"
								className="h-7 px-2.5 text-xs"
								onClick={onStartTabTour}
							>
								<Compass className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Tour tab này
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="h-7 px-2 text-xs"
								onClick={onToggleCollapse}
							>
								<ChevronUp className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
								Thu gọn
							</Button>
							<Button
								type="button"
								size="sm"
								variant="ghost"
								className="h-7 px-2 text-xs"
								onClick={onDisableHints}
							>
								Tắt gợi ý
							</Button>
						</div>
					</div>

					{/* Summary & contextual HelpPins */}
					<div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
						<div className="space-y-0.5 max-w-4xl">
							<div className="flex flex-wrap items-center gap-1.5">
								<Badge variant="secondary" className="text-[11px]">
									Bước {meta.stepNumber}/8 · {meta.shortLabel}
								</Badge>
								<span className="font-medium text-foreground">
									{meta.summary}
								</span>
							</div>
							<p className="text-foreground/80">
								<strong>Dùng khi nào: </strong>
								{meta.when}
							</p>
						</div>

						<div className="flex flex-wrap items-center gap-1.5">
							{meta.pins.map((pin) => (
								<HelpPin
									key={pin.id}
									item={pin}
									label={pin.title}
									onNavigateTab={(t, sub) => onNavigateTab(t, sub ?? null)}
									onStartRelatedTour={() => onStartTabTour()}
								/>
							))}
						</div>
					</div>
				</CardContent>
			</Card>
		);
	},
);

TabGuideBanner.displayName = "TabGuideBanner";
