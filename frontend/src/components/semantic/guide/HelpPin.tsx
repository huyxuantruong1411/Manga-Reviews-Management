import { ArrowRight, Compass, HelpCircle, X } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import type React from "react";
import { memo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { GuideCardContent, GuideTabKey } from "./guideContent";

interface HelpPinProps {
	item: GuideCardContent;
	label?: string;
	side?: "top" | "bottom" | "left" | "right";
	onStartRelatedTour?: (tab: GuideTabKey, sub?: string) => void;
	onNavigateTab?: (tab: GuideTabKey, sub?: string) => void;
}

export const HelpPin: React.FC<HelpPinProps> = memo(
	({ item, label, side = "bottom", onStartRelatedTour, onNavigateTab }) => {
		const [open, setOpen] = useState(false);

		return (
			<PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
				<PopoverPrimitive.Trigger asChild>
					<button
						type="button"
						aria-label={`Hướng dẫn: ${item.title}`}
						aria-expanded={open}
						className="inline-flex min-h-7 items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground shadow-2xs transition-colors hover:border-brand-orange/60 hover:bg-brand-orange/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
					>
						<HelpCircle
							className="h-3.5 w-3.5 text-brand-orange shrink-0"
							aria-hidden="true"
						/>
						{label && <span>{label}</span>}
					</button>
				</PopoverPrimitive.Trigger>
				<PopoverPrimitive.Portal>
					<PopoverPrimitive.Content
						side={side}
						align="start"
						sideOffset={8}
						sticky="always"
						collisionPadding={12}
						className="z-50 w-[min(calc(100vw-24px),23rem)] origin-(--radix-popover-content-transform-origin) rounded-xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg outline-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
					>
						<div className="space-y-2.5">
							<div className="flex items-start justify-between gap-2">
								<div className="space-y-0.5">
									<div className="flex items-center gap-1.5">
										<HelpCircle
											className="h-3.5 w-3.5 text-brand-orange shrink-0"
											aria-hidden="true"
										/>
										<span className="font-semibold text-sm text-popover-foreground">
											{item.title}
										</span>
									</div>
								</div>
								<button
									type="button"
									aria-label="Đóng thẻ gợi ý"
									onClick={() => setOpen(false)}
									className="rounded-md p-1 text-foreground/70 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
								>
									<X className="h-3.5 w-3.5" aria-hidden="true" />
								</button>
							</div>

							<div className="space-y-1.5 leading-relaxed">
								<p>
									<strong className="text-popover-foreground">
										Chức năng:{" "}
									</strong>
									<span className="text-foreground/85">{item.what}</span>
								</p>
								<p>
									<strong className="text-popover-foreground">
										Dùng khi nào:{" "}
									</strong>
									<span className="text-foreground/85">{item.when}</span>
								</p>
							</div>

							<div className="space-y-1 rounded-lg border border-border bg-muted/40 p-2.5">
								<div className="font-semibold text-popover-foreground">
									Luồng thao tác
								</div>
								<ol className="list-decimal pl-4 space-y-1 text-foreground/85">
									{item.steps.map((step) => (
										<li key={step}>{step}</li>
									))}
								</ol>
							</div>

							{item.tips.length > 0 && (
								<div className="space-y-1">
									<div className="font-semibold text-popover-foreground">
										Lưu ý &amp; Mẹo
									</div>
									<ul className="list-disc pl-4 space-y-0.5 text-foreground/80">
										{item.tips.map((tip) => (
											<li key={tip}>{tip}</li>
										))}
									</ul>
								</div>
							)}

							{item.shortcuts && item.shortcuts.length > 0 && (
								<div className="flex flex-wrap gap-1.5 pt-0.5">
									{item.shortcuts.map((sc) => (
										<Badge
											key={sc.key}
											variant="secondary"
											className="gap-1 font-normal text-[11px]"
										>
											<kbd className="rounded border border-border bg-background px-1 font-mono text-[10px]">
												{sc.key}
											</kbd>
											<span>{sc.label}</span>
										</Badge>
									))}
								</div>
							)}

							{(onStartRelatedTour || (item.relatedTab && onNavigateTab)) && (
								<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
									{onStartRelatedTour && (
										<Button
											type="button"
											size="sm"
											variant="outline"
											className="h-7 text-[11px]"
											onClick={() => {
												setOpen(false);
												onStartRelatedTour(
													item.relatedTab?.tab ?? "curation",
													item.relatedTab?.sub,
												);
											}}
										>
											<Compass className="mr-1 h-3 w-3" aria-hidden="true" />
											Xem trong Tour
										</Button>
									)}
									{item.relatedTab && onNavigateTab && (
										<Button
											type="button"
											size="sm"
											variant="ghost"
											className="h-7 text-[11px]"
											onClick={() => {
												const target = item.relatedTab;
												if (!target) return;
												setOpen(false);
												onNavigateTab(target.tab, target.sub);
											}}
										>
											<span>{item.relatedTab.label}</span>
											<ArrowRight className="ml-1 h-3 w-3" aria-hidden="true" />
										</Button>
									)}
								</div>
							)}
						</div>
						<PopoverPrimitive.Arrow
							data-slot="help-pin-arrow"
							width={14}
							height={8}
							className="fill-popover stroke-border"
						/>
					</PopoverPrimitive.Content>
				</PopoverPrimitive.Portal>
			</PopoverPrimitive.Root>
		);
	},
);

HelpPin.displayName = "HelpPin";
