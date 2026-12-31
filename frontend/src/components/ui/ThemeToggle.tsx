import {
	Image as ImageIcon,
	LayoutGrid,
	Monitor,
	Moon,
	Palette,
	Rows3,
	Sparkles,
	Sun,
} from "lucide-react";
import type React from "react";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import {
	type AppearanceLayout,
	type AppearanceMode,
	type AppearancePalette,
	LAYOUT_OPTIONS,
	PALETTE_OPTIONS,
	useAppearance,
} from "@/hooks/useAppearance";
import { applyWithReveal, getEventOrigin } from "@/lib/applyWithReveal";
import { openThemePicker } from "@/lib/themePicker";
import { Button } from "./button";

export const ThemeToggle: React.FC = () => {
	const {
		mode,
		palette,
		layout,
		resolvedMode,
		resolvedMotion,
		singleKeyShortcuts,
		setMode,
		setPalette,
		setLayout,
	} = useAppearance();

	const handleModeChange = (next: string, event?: Event) => {
		const { x, y } = getEventOrigin(event as MouseEvent | undefined);
		void applyWithReveal(
			() => setMode(next as AppearanceMode),
			x,
			y,
			resolvedMotion,
		);
	};

	const handlePaletteChange = (next: string, event?: Event) => {
		const { x, y } = getEventOrigin(event as MouseEvent | undefined);
		void applyWithReveal(
			() => setPalette(next as AppearancePalette),
			x,
			y,
			resolvedMotion,
		);
	};

	const handleLayoutChange = (next: string) => {
		void applyWithReveal(
			() => setLayout(next as AppearanceLayout),
			undefined,
			undefined,
			resolvedMotion,
		);
	};

	const layoutIcon = (id: AppearanceLayout) => {
		switch (id) {
			case "mangadex":
				return <ImageIcon className="size-3.5" aria-hidden="true" />;
			case "cinematic":
				return <Sparkles className="size-3.5" aria-hidden="true" />;
			case "compact":
				return <Rows3 className="size-3.5" aria-hidden="true" />;
			default:
				return <LayoutGrid className="size-3.5" aria-hidden="true" />;
		}
	};

	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					aria-label="Đổi giao diện"
					title={
						singleKeyShortcuts
							? "Đổi giao diện & bộ màu (Shift+T)"
							: "Đổi giao diện & bộ màu"
					}
					className="size-9 rounded-xl text-muted-foreground hover:text-foreground"
				>
					{resolvedMode === "dark" ? (
						<Moon className="size-5" aria-hidden="true" />
					) : (
						<Sun className="size-5" aria-hidden="true" />
					)}
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-56">
				<DropdownMenuLabel className="flex items-center gap-1.5 text-xs text-muted-foreground">
					<Sun className="size-3.5" aria-hidden="true" />
					<span>Chế độ</span>
				</DropdownMenuLabel>
				<DropdownMenuRadioGroup value={mode} onValueChange={handleModeChange}>
					<DropdownMenuRadioItem value="system">
						<Monitor className="size-4" aria-hidden="true" />
						<span>Theo hệ thống</span>
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="light">
						<Sun className="size-4" aria-hidden="true" />
						<span>Sáng</span>
					</DropdownMenuRadioItem>
					<DropdownMenuRadioItem value="dark">
						<Moon className="size-4" aria-hidden="true" />
						<span>Tối</span>
					</DropdownMenuRadioItem>
				</DropdownMenuRadioGroup>

				<DropdownMenuSeparator />

				<DropdownMenuLabel className="flex items-center gap-1.5 text-xs text-muted-foreground">
					<Palette className="size-3.5" aria-hidden="true" />
					<span>Bộ màu</span>
				</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={palette}
					onValueChange={handlePaletteChange}
				>
					{PALETTE_OPTIONS.map((opt) => (
						<DropdownMenuRadioItem key={opt.id} value={opt.id}>
							<span
								data-swatch-palette={opt.id}
								aria-hidden="true"
								className="swatch-accent inline-block size-3 shrink-0 rounded-full border border-border"
							/>
							<span>{opt.label}</span>
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>

				<DropdownMenuSeparator />

				<DropdownMenuLabel className="flex items-center gap-1.5 text-xs text-muted-foreground">
					<LayoutGrid className="size-3.5" aria-hidden="true" />
					<span>Kiểu hiển thị</span>
				</DropdownMenuLabel>
				<DropdownMenuRadioGroup
					value={layout}
					onValueChange={handleLayoutChange}
				>
					{LAYOUT_OPTIONS.map((opt) => (
						<DropdownMenuRadioItem key={opt.id} value={opt.id}>
							{layoutIcon(opt.id)}
							<span>{opt.label}</span>
						</DropdownMenuRadioItem>
					))}
				</DropdownMenuRadioGroup>

				<DropdownMenuSeparator />

				<DropdownMenuItem onSelect={() => openThemePicker()}>
					<Palette className="size-4" aria-hidden="true" />
					<span>Bộ chọn giao diện nhanh</span>
					{singleKeyShortcuts && <Kbd className="ml-auto">Shift+T</Kbd>}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
};

export default ThemeToggle;
