import { cn } from "cn";
import { PanelLeft, PanelRight } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
	Sheet,
	SheetContent,
	SheetHeader,
	SheetTitle,
	SheetTrigger,
} from "@/components/ui/sheet";

export interface WorkbenchProps {
	/** Optional top toolbar spanning the workspace */
	toolbar?: React.ReactNode;
	/** Left source/navigation pane */
	leftPane?: React.ReactNode;
	leftTitle?: string;
	leftWidthClass?: string;
	/** Right inspector/details pane */
	rightPane?: React.ReactNode;
	rightTitle?: string;
	rightWidthClass?: string;
	/** Primary canvas content */
	children: React.ReactNode;
	className?: string;
}

export const Workbench: React.FC<WorkbenchProps> = ({
	toolbar,
	leftPane,
	leftTitle = "Nguồn dữ liệu",
	leftWidthClass = "lg:w-72",
	rightPane,
	rightTitle = "Chi tiết & Thuộc tính",
	rightWidthClass = "xl:w-80",
	children,
	className,
}) => {
	const [leftOpenDesktop, setLeftOpenDesktop] = useState(true);
	const [rightOpenDesktop, setRightOpenDesktop] = useState(true);

	return (
		<div
			data-slot="workbench"
			className={cn("flex min-w-0 flex-col gap-3", className)}
		>
			{/* Toolbar + Pane Toggles */}
			{(toolbar || leftPane || rightPane) && (
				<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">
					<div className="flex items-center gap-2">
						{leftPane && (
							<>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setLeftOpenDesktop((v) => !v)}
									aria-pressed={leftOpenDesktop}
									className="hidden lg:inline-flex"
								>
									<PanelLeft className="size-4" />
									<span>{leftOpenDesktop ? `Ẩn ${leftTitle}` : leftTitle}</span>
								</Button>
								<Sheet>
									<SheetTrigger asChild>
										<Button
											type="button"
											variant="outline"
											size="sm"
											className="lg:hidden"
										>
											<PanelLeft className="size-4" />
											<span>{leftTitle}</span>
										</Button>
									</SheetTrigger>
									<SheetContent side="left" className="w-[88vw] max-w-sm">
										<SheetHeader>
											<SheetTitle>{leftTitle}</SheetTitle>
										</SheetHeader>
										<div className="flex-1 overflow-y-auto px-4 pb-6">
											{leftPane}
										</div>
									</SheetContent>
								</Sheet>
							</>
						)}
					</div>

					{toolbar && (
						<div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
							{toolbar}
						</div>
					)}

					<div className="flex items-center gap-2">
						{rightPane && (
							<>
								<Button
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => setRightOpenDesktop((v) => !v)}
									aria-pressed={rightOpenDesktop}
									className="hidden xl:inline-flex"
								>
									<PanelRight className="size-4" />
									<span>
										{rightOpenDesktop ? `Ẩn ${rightTitle}` : rightTitle}
									</span>
								</Button>
								<Sheet>
									<SheetTrigger asChild>
										<Button
											type="button"
											variant="outline"
											size="sm"
											className="xl:hidden"
										>
											<PanelRight className="size-4" />
											<span>{rightTitle}</span>
										</Button>
									</SheetTrigger>
									<SheetContent side="right" className="w-[90vw] max-w-md">
										<SheetHeader>
											<SheetTitle>{rightTitle}</SheetTitle>
										</SheetHeader>
										<div className="flex-1 overflow-y-auto px-4 pb-6">
											{rightPane}
										</div>
									</SheetContent>
								</Sheet>
							</>
						)}
					</div>
				</div>
			)}

			{/* 3-pane body */}
			<div className="flex min-w-0 items-start gap-4">
				{leftPane && leftOpenDesktop && (
					<aside
						aria-label={leftTitle}
						className={cn(
							"hidden shrink-0 rounded-2xl border border-border bg-card p-3 lg:block",
							leftWidthClass,
						)}
					>
						{leftPane}
					</aside>
				)}

				<section className="min-w-0 flex-1">{children}</section>

				{rightPane && rightOpenDesktop && (
					<aside
						aria-label={rightTitle}
						className={cn(
							"hidden shrink-0 rounded-2xl border border-border bg-card p-3 xl:block",
							rightWidthClass,
						)}
					>
						{rightPane}
					</aside>
				)}
			</div>
		</div>
	);
};
