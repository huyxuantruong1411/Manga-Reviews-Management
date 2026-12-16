import { ArrowLeft, ArrowRight, Compass, Eye, EyeOff, X } from "lucide-react";
import { Popover as PopoverPrimitive } from "radix-ui";
import type React from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { GUIDE_TOUR_STEPS, type GuideTabKey } from "./guideContent";

interface SpotlightRect {
	left: number;
	top: number;
	width: number;
	height: number;
	vw: number;
	vh: number;
}

interface SemanticGuideTourProps {
	open: boolean;
	stepIndex: number;
	dimBackdrop: boolean;
	onToggleDimBackdrop: () => void;
	onNext: () => void;
	onPrev: () => void;
	onGoToStep: (idx: number) => void;
	onNavigateTab: (tab: GuideTabKey, sub?: string | null) => void;
	onClose: (resetProgress?: boolean) => void;
}

export const SemanticGuideTour: React.FC<SemanticGuideTourProps> = ({
	open,
	stepIndex,
	dimBackdrop,
	onToggleDimBackdrop,
	onNext,
	onPrev,
	onGoToStep,
	onNavigateTab,
	onClose,
}) => {
	const maskId = useId().replace(/:/g, "");
	const totalSteps = GUIDE_TOUR_STEPS.length;
	const step = GUIDE_TOUR_STEPS[stepIndex] ?? GUIDE_TOUR_STEPS[0];

	const [rect, setRect] = useState<SpotlightRect | null>(null);
	const rectRef = useRef<SpotlightRect | null>(null);
	const targetElRef = useRef<HTMLElement | null>(null);
	const scrolledStepRef = useRef<string | null>(null);
	const dialogRef = useRef<HTMLDivElement | null>(null);
	const prevFocusRef = useRef<HTMLElement | null>(null);
	const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => {
		if (typeof window === "undefined") return false;
		try {
			return window.localStorage.getItem("semantic_lab_tour_dismissed") === "1";
		} catch {
			return false;
		}
	});

	const virtualAnchorRef = useRef<{ getBoundingClientRect: () => DOMRect }>({
		getBoundingClientRect: () => {
			if (targetElRef.current) {
				return targetElRef.current.getBoundingClientRect();
			}
			const r = rectRef.current;
			if (r) {
				return DOMRect.fromRect({
					x: r.left,
					y: r.top,
					width: r.width,
					height: r.height,
				});
			}
			return DOMRect.fromRect({ x: 16, y: 16, width: 10, height: 10 });
		},
	});

	useEffect(() => {
		if (!open || !step) {
			setRect(null);
			rectRef.current = null;
			targetElRef.current = null;
			scrolledStepRef.current = null;
			return;
		}

		let cancelled = false;
		let rafId = 0;
		let ro: ResizeObserver | null = null;
		let pollTimer: number | null = null;

		const measure = (shouldScroll: boolean) => {
			if (cancelled) return false;
			const el = document.querySelector<HTMLElement>(
				`[data-guide-id="${step.targetId}"]`,
			);
			if (!el) {
				return false;
			}
			targetElRef.current = el;
			if (shouldScroll && scrolledStepRef.current !== step.id) {
				scrolledStepRef.current = step.id;
				const reduceMotion =
					typeof window.matchMedia === "function" &&
					window.matchMedia("(prefers-reduced-motion: reduce)").matches;
				el.scrollIntoView({
					behavior: reduceMotion ? "auto" : "smooth",
					block: "nearest",
					inline: "nearest",
				});
			}
			const box = el.getBoundingClientRect();
			const nextRect: SpotlightRect = {
				left: Math.max(0, box.left),
				top: Math.max(0, box.top),
				width: Math.max(0, box.width),
				height: Math.max(0, box.height),
				vw: window.innerWidth,
				vh: window.innerHeight,
			};
			rectRef.current = nextRect;
			setRect(nextRect);

			if (!ro && typeof ResizeObserver !== "undefined") {
				ro = new ResizeObserver(() => {
					measure(false);
				});
				ro.observe(el);
			}
			return true;
		};

		const tryFindTarget = (attempt = 0) => {
			if (cancelled) return;
			const found = measure(true);
			if (found) {
				// Chờ mượt sau scrollIntoView để arrow Radix căn lại chính xác
				window.setTimeout(() => {
					if (!cancelled) {
						measure(false);
						window.dispatchEvent(new Event("resize"));
					}
				}, 120);
				return;
			}
			if (attempt < 16) {
				pollTimer = window.setTimeout(() => tryFindTarget(attempt + 1), 60);
			} else {
				targetElRef.current = null;
				rectRef.current = null;
				setRect(null);
			}
		};

		rafId = window.requestAnimationFrame(() => tryFindTarget(0));

		const onViewportChange = () => {
			measure(false);
		};
		window.addEventListener("scroll", onViewportChange, true);
		window.addEventListener("resize", onViewportChange);

		return () => {
			cancelled = true;
			window.cancelAnimationFrame(rafId);
			if (pollTimer !== null) window.clearTimeout(pollTimer);
			if (ro) ro.disconnect();
			window.removeEventListener("scroll", onViewportChange, true);
			window.removeEventListener("resize", onViewportChange);
		};
	}, [open, step]);

	const paddedBox = useMemo(() => {
		if (!rect) return null;
		const pad = 6;
		const x = Math.max(0, rect.left - pad);
		const y = Math.max(0, rect.top - pad);
		const maxRight = Math.min(rect.vw, rect.left + rect.width + pad);
		const maxBottom = Math.min(rect.vh, rect.top + rect.height + pad);
		return {
			x,
			y,
			w: Math.max(0, maxRight - x),
			h: Math.max(0, maxBottom - y),
			vw: rect.vw,
			vh: rect.vh,
		};
	}, [rect]);

	useEffect(() => {
		if (!open || !dimBackdrop || !paddedBox) return;
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target as Element | null;
			if (target?.closest('[role="dialog"]')) return;
			const insideHole =
				e.clientX >= paddedBox.x &&
				e.clientX <= paddedBox.x + paddedBox.w &&
				e.clientY >= paddedBox.y &&
				e.clientY <= paddedBox.y + paddedBox.h;
			if (!insideHole) {
				onClose(false);
			}
		};
		window.addEventListener("pointerdown", onPointerDown);
		return () => window.removeEventListener("pointerdown", onPointerDown);
	}, [dimBackdrop, onClose, open, paddedBox]);

	useEffect(() => {
		if (!open) {
			const prev = prevFocusRef.current;
			prevFocusRef.current = null;
			if (prev && typeof prev.focus === "function" && prev.isConnected) {
				window.requestAnimationFrame(() => prev.focus());
			}
			return;
		}
		if (
			!prevFocusRef.current &&
			document.activeElement instanceof HTMLElement
		) {
			prevFocusRef.current = document.activeElement;
		}
		const frame = window.requestAnimationFrame(() => {
			if (
				dialogRef.current &&
				!dialogRef.current.contains(document.activeElement)
			) {
				dialogRef.current.focus();
			}
		});
		return () => window.cancelAnimationFrame(frame);
	}, [open]);

	useEffect(() => {
		if (!open || !dimBackdrop) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "Tab" || !dialogRef.current) return;
			const focusables = Array.from(
				dialogRef.current.querySelectorAll<HTMLElement>(
					'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
				),
			).filter((el) => el.offsetParent !== null);
			if (focusables.length === 0) return;
			const first = focusables[0];
			const last = focusables[focusables.length - 1];
			if (
				e.shiftKey &&
				(document.activeElement === first ||
					document.activeElement === dialogRef.current)
			) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && document.activeElement === last) {
				e.preventDefault();
				first.focus();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [dimBackdrop, open]);

	if (!open || !step) return null;

	const isLast = stepIndex >= totalSteps - 1;
	const progressPct = Math.round(((stepIndex + 1) / totalSteps) * 100);

	const cardInner = (
		<div
			ref={dialogRef}
			tabIndex={-1}
			role="dialog"
			aria-modal={dimBackdrop ? "true" : "false"}
			aria-label={`Hướng dẫn bước ${stepIndex + 1} trên ${totalSteps}: ${step.title}`}
			className="flex max-h-[min(calc(var(--radix-popover-content-available-height,540px)-8px),calc(100dvh-24px))] flex-col gap-1.5 text-xs text-popover-foreground outline-none"
		>
			<div className="sr-only" aria-live="polite">
				{`Bước ${stepIndex + 1} trên ${totalSteps}: ${step.title}`}
			</div>
			{/* Header row */}
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5">
				<div className="flex items-center gap-1.5">
					<Compass
						className="h-3.5 w-3.5 text-brand-orange shrink-0"
						aria-hidden="true"
					/>
					<Badge variant="secondary" className="font-mono text-xs">
						Bước {stepIndex + 1} / {totalSteps}
					</Badge>
					{step.badge && (
						<Badge variant="outline" className="text-xs">
							{step.badge}
						</Badge>
					)}
				</div>

				<div className="flex items-center gap-0.5">
					<button
						type="button"
						onClick={onToggleDimBackdrop}
						aria-label={
							dimBackdrop
								? "Bỏ làm mờ nền để thao tác tự do"
								: "Bật làm mờ nền nổi bật"
						}
						title={
							dimBackdrop
								? "Bỏ làm mờ nền để thao tác tự do"
								: "Bật làm mờ nền nổi bật"
						}
						className="rounded-md p-1 text-foreground/75 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
					>
						{dimBackdrop ? (
							<EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
						) : (
							<Eye className="h-3.5 w-3.5" aria-hidden="true" />
						)}
					</button>
					<button
						type="button"
						onClick={() => onClose(false)}
						aria-label="Đóng hướng dẫn (giữ vị trí hiện tại)"
						className="rounded-md p-1 text-foreground/75 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
					>
						<X className="h-3.5 w-3.5" aria-hidden="true" />
					</button>
				</div>
			</div>

			{/* Progress & Quick step jump */}
			<div className="shrink-0 space-y-1">
				<Progress
					value={progressPct}
					className="h-1"
					aria-label="Tiến độ hướng dẫn"
				/>
				<label htmlFor="guide-jump-select" className="sr-only">
					Chuyển nhanh tới bước hướng dẫn
				</label>
				<select
					id="guide-jump-select"
					aria-label="Chuyển nhanh tới bước hướng dẫn"
					value={stepIndex}
					onChange={(e) => onGoToStep(Number(e.target.value))}
					className="w-full rounded-md border border-border bg-background px-2 py-1 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					{GUIDE_TOUR_STEPS.map((s, idx) => (
						<option key={s.id} value={idx}>
							{idx + 1}. {s.title}
						</option>
					))}
				</select>
			</div>

			{/* Scroll-safe body on ultra-short viewports while naturally fitting desktop/mobile */}
			<ScrollArea className="min-h-0 flex-1">
				<section
					aria-label="Nội dung bước hướng dẫn"
					className="space-y-1.5 pr-2 leading-snug"
				>
					<h3 className="text-sm font-bold text-popover-foreground">
						{step.title}
					</h3>
					<p>
						<strong className="text-popover-foreground">Chức năng: </strong>
						<span className="text-foreground/85">{step.what}</span>
					</p>
					<p>
						<strong className="text-popover-foreground">Dùng khi nào: </strong>
						<span className="text-foreground/85">{step.when}</span>
					</p>

					<div className="rounded-lg border border-border bg-muted/40 p-2 space-y-0.5">
						<div className="font-semibold text-popover-foreground">
							Luồng thao tác
						</div>
						<ol className="list-decimal pl-4 space-y-0.5 text-foreground/85">
							{step.steps.map((line) => (
								<li key={line}>{line}</li>
							))}
						</ol>
					</div>

					{step.tips.length > 0 && (
						<div className="space-y-0.5">
							<div className="font-semibold text-popover-foreground">
								Lưu ý &amp; Mẹo
							</div>
							<ul className="list-disc pl-4 space-y-0.5 text-foreground/80">
								{step.tips.map((tip) => (
									<li key={tip}>{tip}</li>
								))}
							</ul>
						</div>
					)}

					{step.shortcuts && step.shortcuts.length > 0 && (
						<div className="flex flex-wrap gap-1.5">
							{step.shortcuts.map((sc) => (
								<Badge
									key={sc.key}
									variant="secondary"
									className="gap-1 font-normal text-xs"
								>
									<kbd className="rounded border border-border bg-background px-1 font-mono text-xs">
										{sc.key}
									</kbd>
									<span>{sc.label}</span>
								</Badge>
							))}
						</div>
					)}

					{step.relatedTab && (
						<div>
							<button
								type="button"
								onClick={() =>
									onNavigateTab(
										step.relatedTab?.tab ?? step.tab,
										step.relatedTab?.sub ?? null,
									)
								}
								className="inline-flex items-center gap-1 font-medium text-foreground underline decoration-brand-orange underline-offset-4 hover:text-foreground/80 cursor-pointer"
							>
								<span>{step.relatedTab.label}</span>
								<ArrowRight className="h-3 w-3" aria-hidden="true" />
							</button>
						</div>
					)}
				</section>
			</ScrollArea>

			{/* Footer navigation pinned inside viewport */}
			<div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
				<div className="flex items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						disabled={stepIndex <= 0}
						onClick={onPrev}
					>
						<ArrowLeft className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
						Quay lại
					</Button>
					<label className="inline-flex items-center gap-1 text-xs text-muted-foreground cursor-pointer select-none">
						<input
							type="checkbox"
							checked={dontShowAgain}
							onChange={(e) => {
								const next = e.target.checked;
								setDontShowAgain(next);
								try {
									if (next) {
										window.localStorage.setItem(
											"semantic_lab_tour_dismissed",
											"1",
										);
									} else {
										window.localStorage.removeItem(
											"semantic_lab_tour_dismissed",
										);
									}
								} catch {
									// ignore
								}
							}}
							className="h-3.5 w-3.5 accent-brand-orange cursor-pointer"
						/>
						<span>Không hiện lại</span>
					</label>
				</div>
				<span className="hidden sm:inline text-xs text-foreground/70">
					← / → · Esc
				</span>
				<Button
					type="button"
					size="sm"
					onClick={() => (isLast ? onClose(true) : onNext())}
				>
					{isLast ? "Hoàn tất" : "Tiếp theo"}
					{!isLast && (
						<ArrowRight className="ml-1 h-3.5 w-3.5" aria-hidden="true" />
					)}
				</Button>
			</div>
		</div>
	);

	return (
		<>
			{/* Non-blocking SVG Spotlight Overlay: clicks inside hole pass straight through */}
			{dimBackdrop && paddedBox && (
				<svg
					aria-hidden="true"
					data-testid="guide-spotlight"
					className="fixed inset-0 z-40 h-full w-full pointer-events-none"
					viewBox={`0 0 ${paddedBox.vw} ${paddedBox.vh}`}
				>
					<defs>
						<mask id={maskId}>
							<rect
								x={0}
								y={0}
								width={paddedBox.vw}
								height={paddedBox.vh}
								fill="white"
							/>
							<rect
								x={paddedBox.x}
								y={paddedBox.y}
								width={paddedBox.w}
								height={paddedBox.h}
								rx={10}
								fill="black"
							/>
						</mask>
					</defs>
					<rect
						x={0}
						y={0}
						width={paddedBox.vw}
						height={paddedBox.vh}
						className="fill-foreground/30 dark:fill-black/55"
						mask={`url(#${maskId})`}
					/>
					<rect
						x={paddedBox.x}
						y={paddedBox.y}
						width={paddedBox.w}
						height={paddedBox.h}
						rx={10}
						fill="none"
						className="stroke-brand-orange"
						strokeWidth={2.5}
					/>
				</svg>
			)}

			{rect ? (
				<PopoverPrimitive.Root open={true} modal={false}>
					<PopoverPrimitive.Anchor virtualRef={virtualAnchorRef} />
					<PopoverPrimitive.Portal>
						<PopoverPrimitive.Content
							key={step.id}
							side={step.side ?? "bottom"}
							align="center"
							sideOffset={10}
							sticky="always"
							collisionPadding={12}
							avoidCollisions={true}
							onOpenAutoFocus={(e) => e.preventDefault()}
							onInteractOutside={(e) => e.preventDefault()}
							className="z-50 w-[min(calc(100vw-24px),25rem)] origin-(--radix-popover-content-transform-origin) rounded-xl border border-brand-orange/60 bg-popover p-3 text-popover-foreground shadow-xl outline-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95"
						>
							{cardInner}
							<PopoverPrimitive.Arrow
								data-slot="guide-tour-arrow"
								width={16}
								height={9}
								className="fill-popover stroke-border"
							/>
						</PopoverPrimitive.Content>
					</PopoverPrimitive.Portal>
				</PopoverPrimitive.Root>
			) : (
				<div className="fixed bottom-4 left-1/2 z-50 w-[min(calc(100vw-24px),25rem)] -translate-x-1/2 rounded-xl border border-brand-orange/60 bg-popover p-4 text-popover-foreground shadow-xl">
					{cardInner}
				</div>
			)}
		</>
	);
};
