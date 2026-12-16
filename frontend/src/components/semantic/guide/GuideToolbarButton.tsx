import { Compass, HelpCircle, Play, RotateCcw } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { GUIDE_TOUR_STEPS } from "./guideContent";

interface GuideToolbarButtonProps {
	hintsEnabled: boolean;
	lastSavedStep: number | null;
	onToggleHints: () => void;
	onSetHintsEnabled: (next: boolean) => void;
	onStartFullTour: () => void;
	onStartTabTour: () => void;
	onResumeTour: () => void;
}

export const GuideToolbarButton: React.FC<GuideToolbarButtonProps> = ({
	hintsEnabled,
	lastSavedStep,
	onToggleHints,
	onSetHintsEnabled,
	onStartFullTour,
	onStartTabTour,
	onResumeTour,
}) => {
	const [menuOpen, setMenuOpen] = useState(false);

	return (
		<div className="flex flex-nowrap items-center gap-1.5 shrink-0">
			<Button
				type="button"
				size="sm"
				variant="outline"
				aria-pressed={hintsEnabled}
				onClick={onToggleHints}
				className={`min-h-10 sm:min-h-8 ${
					hintsEnabled
						? "border-brand-orange/60 bg-brand-orange/10 text-foreground"
						: ""
				}`}
			>
				<HelpCircle
					className="mr-1.5 h-4 w-4 text-brand-orange"
					aria-hidden="true"
				/>
				<span>Gợi ý</span>
			</Button>

			<Popover open={menuOpen} onOpenChange={setMenuOpen}>
				<PopoverTrigger asChild>
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="min-h-10 sm:min-h-8"
					>
						<Compass
							className="mr-1.5 h-4 w-4 text-brand-orange"
							aria-hidden="true"
						/>
						<span>Tour hướng dẫn</span>
					</Button>
				</PopoverTrigger>
				<PopoverContent align="end" className="w-72 p-3 text-xs space-y-2.5">
					<div className="font-semibold text-sm">
						Hướng dẫn tương tác Phòng đặc trưng
					</div>

					<div className="flex flex-col gap-1.5">
						{lastSavedStep !== null && (
							<Button
								type="button"
								size="sm"
								className="justify-start"
								onClick={() => {
									setMenuOpen(false);
									onResumeTour();
								}}
							>
								<RotateCcw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
								<span>
									Tiếp tục bước {lastSavedStep + 1} / {GUIDE_TOUR_STEPS.length}
								</span>
							</Button>
						)}

						<Button
							type="button"
							size="sm"
							variant={lastSavedStep !== null ? "outline" : "default"}
							className="justify-start"
							onClick={() => {
								setMenuOpen(false);
								onStartFullTour();
							}}
						>
							<Play className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							<span>Tour toàn bộ 8 tab ({GUIDE_TOUR_STEPS.length} bước)</span>
						</Button>

						<Button
							type="button"
							size="sm"
							variant="outline"
							className="justify-start"
							onClick={() => {
								setMenuOpen(false);
								onStartTabTour();
							}}
						>
							<Compass className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
							<span>Tour nhanh tab hiện tại</span>
						</Button>
					</div>

					<div className="border-t border-border pt-2 space-y-2">
						<div className="flex items-center gap-2">
							<Checkbox
								id="guide-menu-hints-toggle"
								checked={hintsEnabled}
								onCheckedChange={(c) => onSetHintsEnabled(Boolean(c))}
							/>
							<label
								htmlFor="guide-menu-hints-toggle"
								className="cursor-pointer font-medium"
							>
								Hiện gợi ý (?) &amp; sơ đồ luồng
							</label>
						</div>
						<p className="text-xs text-foreground/75">
							Phím tắt khi mở tour: ← Quay lại · → Tiếp theo · Esc Đóng
						</p>
					</div>
				</PopoverContent>
			</Popover>
		</div>
	);
};
