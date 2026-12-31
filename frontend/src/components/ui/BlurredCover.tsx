import { Eye, EyeOff, ShieldAlert } from "lucide-react";
import type React from "react";
import { useState } from "react";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import {
	coverDisplayMode,
	isCoverProxyUrl,
	isSafeCoverUrl,
	resolveSafeCoverUrl,
} from "@/lib/coverSafety";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Skeleton } from "./skeleton";

interface BlurredCoverProps {
	src: string | null | undefined;
	fallbackSrc?: string | null;
	alt: string;
	className?: string;
	shouldBlur: boolean;
	censored?: boolean;
	contentRating?: string | null;
	showCensoredTitle?: boolean;
	referrerPolicy?: React.HTMLAttributeReferrerPolicy;
	onClick?: (e: React.MouseEvent) => void;
}

export const BlurredCover: React.FC<BlurredCoverProps> = (props) => (
	<CoverImage
		key={`${props.src || "missing"}:${props.fallbackSrc || "none"}:${props.shouldBlur}:${Boolean(props.censored)}`}
		{...props}
	/>
);

const CoverImage: React.FC<BlurredCoverProps> = ({
	src,
	fallbackSrc,
	alt,
	className = "w-full h-full object-cover",
	shouldBlur,
	censored = false,
	contentRating,
	showCensoredTitle = true,
	referrerPolicy = "no-referrer",
	onClick,
}) => {
	const { rules } = useMangaBlur();
	const streaming = rules.enabled;

	const [revealed, setRevealed] = useState(false);
	const [loaded, setLoaded] = useState(false);
	const [failed, setFailed] = useState(false);
	const [usedFallback, setUsedFallback] = useState(false);
	const [attempt, setAttempt] = useState(0);

	const resolvedPrimary = src ? resolveSafeCoverUrl(src) : null;
	const safeFallback =
		fallbackSrc &&
		resolvedPrimary &&
		!isSafeCoverUrl(resolvedPrimary) &&
		(!streaming || isCoverProxyUrl(fallbackSrc))
			? resolveSafeCoverUrl(fallbackSrc)
			: null;

	const activeSrc =
		usedFallback && safeFallback ? safeFallback : resolvedPrimary;
	const displayMode = coverDisplayMode(activeSrc, contentRating, streaming);

	if (!activeSrc || (streaming && displayMode === "placeholder")) {
		return (
			<div
				data-cover-placeholder="true"
				className="relative flex h-full w-full flex-col items-center justify-center gap-1 rounded border border-border bg-muted p-2 text-center text-xs text-muted-foreground"
			>
				<ShieldAlert
					className="size-4 shrink-0 opacity-70"
					aria-hidden="true"
				/>
				{streaming && alt ? (
					<span className="line-clamp-3 font-semibold leading-snug text-foreground">
						{alt}
					</span>
				) : (
					<span>No Cover</span>
				)}
			</div>
		);
	}

	const isServerSafeVariant = Boolean(censored || isSafeCoverUrl(activeSrc));
	const isCurrentlyBlurred = !streaming && shouldBlur && !revealed;
	const showStreamTitleOverlay =
		streaming &&
		showCensoredTitle &&
		Boolean(alt) &&
		(isServerSafeVariant || shouldBlur);

	if (failed) {
		return (
			<div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-muted p-2 text-center text-xs text-muted-foreground">
				<span>Không tải được ảnh bìa</span>
				<Button
					type="button"
					size="sm"
					variant="outline"
					className="h-auto whitespace-normal"
					onClick={(event) => {
						event.preventDefault();
						event.stopPropagation();
						setUsedFallback(false);
						setFailed(false);
						setLoaded(false);
						setAttempt((value) => value + 1);
					}}
				>
					Tải lại ảnh bìa
				</Button>
			</div>
		);
	}

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: optional click/key trigger wrapping nested buttons
		<div
			role={onClick ? "button" : undefined}
			tabIndex={onClick ? 0 : undefined}
			className="@container relative h-full w-full overflow-hidden group/blur"
			onClick={onClick}
			onKeyDown={
				onClick
					? (e) => {
							if (e.key === "Enter" || e.key === " ") {
								e.preventDefault();
								onClick(e as unknown as React.MouseEvent);
							}
						}
					: undefined
			}
		>
			{!loaded && (
				<Skeleton
					className="absolute inset-0 h-full w-full animate-shimmer motion-reduce:after:hidden"
					aria-hidden="true"
				/>
			)}
			<img
				key={`${attempt}:${usedFallback ? "fb" : "primary"}`}
				ref={(el) => {
					if (el?.complete && el.naturalWidth > 0 && !loaded) {
						setLoaded(true);
					}
				}}
				src={activeSrc}
				alt={alt}
				onLoad={() => setLoaded(true)}
				onError={() => {
					if (!usedFallback && safeFallback && safeFallback !== activeSrc) {
						setUsedFallback(true);
						setLoaded(false);
						return;
					}
					setFailed(true);
				}}
				className={cn(
					className,
					loaded ? "opacity-100" : "opacity-0",
					"transition-opacity duration-200",
					isCurrentlyBlurred && "scale-110 brightness-40 blur-2xl filter",
				)}
				referrerPolicy={
					usedFallback || isSafeCoverUrl(activeSrc)
						? "strict-origin-when-cross-origin"
						: referrerPolicy
				}
				loading="lazy"
				decoding="async"
				draggable={false}
			/>

			{showStreamTitleOverlay && (
				<div
					data-testid="censored-title-overlay"
					className="pointer-events-none absolute inset-x-0 bottom-0 hidden bg-black/80 px-2 py-1.5 text-white @[80px]:block"
				>
					<p className="line-clamp-2 text-xs font-semibold leading-snug">
						{alt}
					</p>
				</div>
			)}

			{isCurrentlyBlurred && (
				<div className="prevent-nav absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/45 backdrop-blur-xs transition duration-200">
					<Button
						type="button"
						size="icon"
						variant="secondary"
						onClick={(e) => {
							e.stopPropagation();
							e.preventDefault();
							setRevealed(true);
						}}
						className="rounded-full border border-white/20 bg-black/85 text-white shadow-lg hover:bg-black"
						title="Reveal cover art"
						aria-label="Reveal cover art"
					>
						<EyeOff className="size-4" />
					</Button>
					<span className="mt-2 select-none text-xs font-extrabold uppercase tracking-wider text-white drop-shadow-md">
						NSFW BLURRED
					</span>
				</div>
			)}

			{!streaming && shouldBlur && revealed && (
				<Button
					type="button"
					size="icon-sm"
					variant="secondary"
					onClick={(e) => {
						e.stopPropagation();
						e.preventDefault();
						setRevealed(false);
					}}
					className="absolute top-2 right-2 z-10 rounded-full border border-white/10 bg-black/85 text-white opacity-0 shadow transition duration-200 hover:bg-black group-hover/blur:opacity-100"
					title="Re-blur cover art"
					aria-label="Re-blur cover art"
				>
					<Eye className="size-3.5" />
				</Button>
			)}
		</div>
	);
};

export default BlurredCover;
