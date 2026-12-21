import { cn } from "cn";
import { EyeOff } from "lucide-react";
import type React from "react";
import { MediaImage } from "@/components/ui/MediaImage";

export interface MangaCoverProps {
	src: string | null | undefined;
	alt: string;
	aspect?: "3/4" | "2/3" | "square";
	blurred?: boolean;
	blurLabel?: string;
	priority?: boolean;
	topLeft?: React.ReactNode;
	topRight?: React.ReactNode;
	bottomOverlay?: React.ReactNode;
	onClick?: (e: React.MouseEvent) => void;
	className?: string;
}

const ASPECT_CLASS: Record<NonNullable<MangaCoverProps["aspect"]>, string> = {
	"3/4": "aspect-[3/4]",
	"2/3": "aspect-[2/3]",
	square: "aspect-square",
};

export const MangaCover: React.FC<MangaCoverProps> = ({
	src,
	alt,
	aspect = "3/4",
	blurred = false,
	blurLabel = "Đã làm mờ",
	priority = false,
	topLeft,
	topRight,
	bottomOverlay,
	onClick,
	className,
}) => {
	return (
		<div
			data-slot="manga-cover"
			className={cn(
				"group relative overflow-hidden rounded-xl border border-border bg-muted",
				ASPECT_CLASS[aspect],
				className,
			)}
		>
			<MediaImage
				src={src}
				alt={alt}
				priority={priority}
				onClick={onClick}
				containerClassName="relative h-full w-full overflow-hidden"
				className={cn(
					"h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]",
					blurred && "scale-110 blur-xl",
				)}
			/>

			{blurred && (
				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/45 text-foreground backdrop-blur-[2px]">
					<EyeOff className="size-5" aria-hidden="true" />
					<span className="text-xs font-semibold">{blurLabel}</span>
				</div>
			)}

			{topLeft && (
				<div className="pointer-events-none absolute top-2 left-2 z-10 flex flex-wrap gap-1">
					{topLeft}
				</div>
			)}

			{topRight && (
				<div className="pointer-events-none absolute top-2 right-2 z-10 flex flex-wrap gap-1">
					{topRight}
				</div>
			)}

			{bottomOverlay && (
				<div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/80 via-black/45 to-transparent p-2.5 pt-8 text-white">
					{bottomOverlay}
				</div>
			)}
		</div>
	);
};
