import { getMangaCoverImageUrl } from "../../api/tierlists";
import type { TierboardDetail } from "../../types/tierboard";
import type { HydratedTierItem, TierlistDetail } from "../../types/tierlist";
import { TIER_COLOR_THEMES } from "../../types/tierlist";

const MAX_CANVAS_DIM = 16384;

export interface ExportableBoard {
	title: string;
	description?: string | null;
	subtitle: string;
	filenameBase: string;
	settings: {
		card_aspect: "portrait" | "square";
		show_rating: boolean;
	};
	tiers: Array<{
		row_id: string;
		label: string;
		color_key: keyof typeof TIER_COLOR_THEMES;
		description?: string | null;
		items: HydratedTierItem[];
		item_count: number;
		average_rating?: number | null;
	}>;
	unranked_pool: HydratedTierItem[];
	analytics: {
		ranked_count: number;
		total_count: number;
		completion_pct: number;
	};
}

function slugifyExportName(value: string): string {
	return (value || "tierlist")
		.trim()
		.replace(/\s+/g, "_")
		.replace(/[^\p{L}\p{N}_-]+/gu, "");
}

function adaptCreatorTierlistForExport(
	tierlist: TierlistDetail,
): ExportableBoard {
	return {
		title: tierlist.title,
		description: tierlist.description,
		subtitle: `Tác giả: ${tierlist.creator_name}  ·  Phân loại: ${tierlist.category_tag}  ·  Tổng số manga đã xếp: ${tierlist.analytics.ranked_count}/${tierlist.analytics.total_creator_mangas}`,
		filenameBase: `${slugifyExportName(tierlist.creator_name)}_tierlist_${slugifyExportName(tierlist.title)}`,
		settings: {
			card_aspect: tierlist.settings.card_aspect,
			show_rating: tierlist.settings.show_rating,
		},
		tiers: tierlist.tiers,
		unranked_pool: tierlist.unranked_pool,
		analytics: {
			ranked_count: tierlist.analytics.ranked_count,
			total_count: tierlist.analytics.total_creator_mangas,
			completion_pct: tierlist.analytics.completion_pct,
		},
	};
}

function adaptTierboardForExport(board: TierboardDetail): ExportableBoard {
	return {
		title: board.title,
		description: board.description,
		subtitle: `Đã xếp: ${board.analytics.ranked_count}/${board.analytics.total_members} bộ  ·  Hoàn thành: ${board.analytics.completion_pct}%`,
		filenameBase: `tierboard_${slugifyExportName(board.title)}`,
		settings: {
			card_aspect: board.settings.card_aspect,
			show_rating: board.settings.show_rating,
		},
		tiers: board.tiers.map((row) => {
			const scores = row.items
				.map((i) => i.personal_rating)
				.filter((s): s is number => s !== null && s !== undefined);
			const average_rating =
				board.settings.show_rating && scores.length > 0
					? Math.round(
							(scores.reduce((a, b) => a + b, 0) / scores.length) * 100,
						) / 100
					: null;
			return {
				row_id: row.row_id,
				label: row.label,
				color_key: row.color_key,
				description: row.description,
				items: row.items,
				item_count: row.items.length,
				average_rating,
			};
		}),
		unranked_pool: board.unranked_pool,
		analytics: {
			ranked_count: board.analytics.ranked_count,
			total_count: board.analytics.total_members,
			completion_pct: board.analytics.completion_pct,
		},
	};
}

export interface ExportTierlistPngOptions {
	safeExport?: boolean;
	streaming?: boolean;
	isCensored?: (item: HydratedTierItem) => boolean;
	isHidden?: (item: HydratedTierItem) => boolean;
}

function wrapCanvasText(
	ctx: CanvasRenderingContext2D,
	text: string,
	maxWidth: number,
	maxLines: number,
): string[] {
	const words = (text || "").trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return [""];
	const lines: string[] = [];
	let current = words[0];
	for (let i = 1; i < words.length; i++) {
		const candidate = `${current} ${words[i]}`;
		if (ctx.measureText(candidate).width <= maxWidth) {
			current = candidate;
		} else {
			lines.push(current);
			if (lines.length === maxLines) {
				const last = lines[maxLines - 1];
				lines[maxLines - 1] = last.length > 1 ? `${last.slice(0, -1)}…` : "…";
				return lines;
			}
			current = words[i];
		}
	}
	lines.push(current);
	return lines.slice(0, maxLines);
}

function drawWrappedCardTitle(
	ctx: CanvasRenderingContext2D,
	title: string,
	cardX: number,
	cardY: number,
	cardWidth: number,
	cardHeight: number,
	asBottomBand: boolean,
): void {
	const paddingX = 6;
	const lineHeight = 12;
	ctx.font = "bold 10px sans-serif";
	const maxLines = asBottomBand
		? 2
		: Math.max(2, Math.floor((cardHeight - 16) / lineHeight));
	const lines = wrapCanvasText(ctx, title, cardWidth - paddingX * 2, maxLines);

	ctx.save();
	ctx.beginPath();
	ctx.roundRect(cardX, cardY, cardWidth, cardHeight, 8);
	ctx.clip();

	if (asBottomBand) {
		const bandHeight = lines.length * lineHeight + 10;
		ctx.fillStyle = "rgba(9, 9, 11, 0.86)";
		ctx.fillRect(cardX, cardY + cardHeight - bandHeight, cardWidth, bandHeight);
		ctx.fillStyle = "#ffffff";
		const startY = cardY + cardHeight - bandHeight + 14;
		for (let idx = 0; idx < lines.length; idx++) {
			ctx.fillText(lines[idx], cardX + paddingX, startY + idx * lineHeight);
		}
	} else {
		ctx.fillStyle = "#e4e4e7";
		const totalHeight = lines.length * lineHeight;
		const startY = cardY + Math.max(16, (cardHeight - totalHeight) / 2 + 8);
		for (let idx = 0; idx < lines.length; idx++) {
			ctx.fillText(lines[idx], cardX + paddingX, startY + idx * lineHeight);
		}
	}
	ctx.restore();
}

/**
 * Helper to load an image element asynchronously.
 */
function loadImage(src: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
		img.src = src;
	});
}

/**
 * Export full tierlist board to a high-resolution PNG image via HTML5 Canvas.
 * Uses same-origin cover images to guarantee zero CORS tainted canvas errors.
 */
export async function exportBoardToPng(
	tierlist: ExportableBoard,
	options?: ExportTierlistPngOptions,
): Promise<void> {
	const canvas = document.createElement("canvas");
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Could not acquire 2D canvas context");

	// Dimensions & Scaling (Retina 2x, clamped safely to canvas limits so no rows are cropped)
	const boardWidth = 1200;
	const headerHeight = 110;
	const rowHeaderWidth = 180;
	const cardWidth = 110;
	const cardHeight = tierlist.settings.card_aspect === "square" ? 110 : 160;
	const cardGap = 12;
	const rowPaddingY = 14;
	const rowPaddingX = 14;

	// Calculate height needed for each tier row based on card wrapping
	const cardsPerRowMax = Math.max(
		1,
		Math.floor(
			(boardWidth - rowHeaderWidth - rowPaddingX * 2) / (cardWidth + cardGap),
		),
	);

	const rowHeights = tierlist.tiers.map((row) => {
		const numCards = row.items.length;
		if (numCards === 0) return 90;
		const numLines = Math.ceil(numCards / cardsPerRowMax);
		return numLines * cardHeight + (numLines - 1) * cardGap + rowPaddingY * 2;
	});

	const totalRowsHeight = rowHeights.reduce((acc, h) => acc + h, 0);
	const footerHeight = 40;
	const boardHeight = headerHeight + totalRowsHeight + footerHeight;
	const scale = Math.min(
		2,
		MAX_CANVAS_DIM / boardWidth,
		MAX_CANVAS_DIM / Math.max(1, boardHeight),
	);

	canvas.width = Math.max(1, Math.floor(boardWidth * scale));
	canvas.height = Math.max(1, Math.floor(boardHeight * scale));
	ctx.scale(scale, scale);

	// 1. Background
	ctx.fillStyle = "#09090b"; // Rich dark background
	ctx.fillRect(0, 0, boardWidth, boardHeight);

	// 2. Header
	ctx.fillStyle = "#18181b";
	ctx.fillRect(0, 0, boardWidth, headerHeight);

	// Header Text
	ctx.fillStyle = "#ffffff";
	ctx.font =
		"bold 28px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
	ctx.fillText(tierlist.title, 32, 48);

	ctx.fillStyle = "#a1a1aa";
	ctx.font =
		"normal 15px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
	ctx.fillText(tierlist.subtitle, 32, 80);

	// 3. Render Each Tier Row
	let currentY = headerHeight;

	for (let i = 0; i < tierlist.tiers.length; i++) {
		const row = tierlist.tiers[i];
		const rHeight = rowHeights[i];
		const theme = TIER_COLOR_THEMES[row.color_key] || TIER_COLOR_THEMES.crimson;

		// Row background
		ctx.fillStyle = i % 2 === 0 ? "#121215" : "#18181b";
		ctx.fillRect(0, currentY, boardWidth, rHeight);

		// Left Header Block
		ctx.fillStyle = theme.canvasBg;
		ctx.fillRect(0, currentY, rowHeaderWidth, rHeight);

		// Left Header Label
		ctx.fillStyle = theme.canvasText;
		ctx.font =
			"black 32px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
		ctx.textAlign = "center";
		ctx.textBaseline = "middle";

		// Label centered
		const labelY = currentY + rHeight / 2 - (row.item_count > 0 ? 10 : 0);
		ctx.fillText(row.label, rowHeaderWidth / 2, labelY);

		// Count indicator
		ctx.font =
			"bold 13px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
		const countStr =
			tierlist.settings.show_rating &&
			row.average_rating !== null &&
			row.average_rating !== undefined
				? `${row.item_count} bộ · ★${row.average_rating}`
				: `${row.item_count} bộ`;
		ctx.fillText(countStr, rowHeaderWidth / 2, labelY + 24);

		// Reset text alignment
		ctx.textAlign = "left";
		ctx.textBaseline = "alphabetic";

		// Draw manga cards inside this row
		const startX = rowHeaderWidth + rowPaddingX;
		const startY = currentY + rowPaddingY;

		for (let j = 0; j < row.items.length; j++) {
			const item = row.items[j];
			const colIdx = j % cardsPerRowMax;
			const lineIdx = Math.floor(j / cardsPerRowMax);

			const cardX = startX + colIdx * (cardWidth + cardGap);
			const cardY = startY + lineIdx * (cardHeight + cardGap);

			// Draw card placeholder
			ctx.fillStyle = "#27272a";
			ctx.beginPath();
			ctx.roundRect(cardX, cardY, cardWidth, cardHeight, 8);
			ctx.fill();

			// Load & Draw Cover Image (skip completely when item is hidden)
			const itemHidden = Boolean(options?.isHidden?.(item));
			const safeExport = Boolean(options?.safeExport);
			const itemCensored = options?.isCensored
				? options.isCensored(item)
				: options?.streaming
					? Boolean(item.cover_censored)
					: (item.content_rating ?? "unknown").toLowerCase() !== "safe";

			if (itemHidden) {
				drawWrappedCardTitle(
					ctx,
					item.title,
					cardX,
					cardY,
					cardWidth,
					cardHeight,
					false,
				);
			} else {
				try {
					const coverUrl = getMangaCoverImageUrl(
						item.manga_id,
						item.selected_minio_key,
						safeExport,
					);
					const img = await loadImage(coverUrl);

					ctx.save();
					ctx.beginPath();
					ctx.roundRect(cardX, cardY, cardWidth, cardHeight, 8);
					ctx.clip();
					ctx.drawImage(img, cardX, cardY, cardWidth, cardHeight);
					ctx.restore();

					if (safeExport && itemCensored) {
						drawWrappedCardTitle(
							ctx,
							item.title,
							cardX,
							cardY,
							cardWidth,
							cardHeight,
							true,
						);
					}
				} catch (_err) {
					drawWrappedCardTitle(
						ctx,
						item.title,
						cardX,
						cardY,
						cardWidth,
						cardHeight,
						false,
					);
				}
			}

			// Draw card border
			ctx.strokeStyle = "#3f3f46";
			ctx.lineWidth = 1;
			ctx.beginPath();
			ctx.roundRect(cardX, cardY, cardWidth, cardHeight, 8);
			ctx.stroke();

			// Note badge on card top
			if (item.note) {
				ctx.fillStyle = "rgba(0, 0, 0, 0.85)";
				ctx.beginPath();
				ctx.roundRect(cardX + 4, cardY + 4, cardWidth - 8, 16, 4);
				ctx.fill();

				ctx.fillStyle = "#ffffff";
				ctx.font = "bold 9px sans-serif";
				const truncatedNote =
					item.note.length > 14 ? `${item.note.slice(0, 13)}…` : item.note;
				ctx.fillText(truncatedNote, cardX + 8, cardY + 15);
			}

			// Rating badge on card bottom
			if (
				tierlist.settings.show_rating &&
				item.personal_rating !== null &&
				item.personal_rating !== undefined
			) {
				ctx.fillStyle = "rgba(0, 0, 0, 0.8)";
				ctx.beginPath();
				ctx.roundRect(
					cardX + cardWidth - 34,
					cardY + cardHeight - 20,
					30,
					16,
					4,
				);
				ctx.fill();

				ctx.fillStyle = "#fbbf24";
				ctx.font = "bold 10px sans-serif";
				ctx.fillText(
					`★${item.personal_rating}`,
					cardX + cardWidth - 30,
					cardY + cardHeight - 8,
				);
			}
		}

		// Divider line
		ctx.strokeStyle = "#27272a";
		ctx.lineWidth = 1;
		ctx.beginPath();
		ctx.moveTo(0, currentY + rHeight);
		ctx.lineTo(boardWidth, currentY + rHeight);
		ctx.stroke();

		currentY += rHeight;
	}

	// 4. Footer
	ctx.fillStyle = "#71717a";
	ctx.font =
		"12px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
	ctx.fillText(
		`Manga Reviews Management  ·  Xuất ngày ${new Date().toLocaleDateString("vi-VN")}`,
		32,
		boardHeight - 16,
	);

	// 5. Trigger download
	return new Promise((resolve) => {
		canvas.toBlob((blob) => {
			if (!blob) return resolve();
			const url = URL.createObjectURL(blob);
			const anchor = document.createElement("a");
			anchor.href = url;
			anchor.download = `${tierlist.filenameBase}.png`;
			anchor.click();
			URL.revokeObjectURL(url);
			resolve();
		}, "image/png");
	});
}

export async function exportTierlistToPng(
	tierlist: TierlistDetail,
	options?: ExportTierlistPngOptions,
): Promise<void> {
	return exportBoardToPng(adaptCreatorTierlistForExport(tierlist), options);
}

export async function exportTierboardToPng(
	board: TierboardDetail,
	options?: ExportTierlistPngOptions,
): Promise<void> {
	return exportBoardToPng(adaptTierboardForExport(board), options);
}

export function generateBoardMarkdown(board: ExportableBoard): string {
	const lines: string[] = [];
	lines.push(`# ${board.title}`);
	if (board.description) {
		lines.push(`> **Mô tả**: ${board.description}`);
	}
	lines.push(`> ${board.subtitle}`);
	lines.push("");

	for (const row of board.tiers) {
		const theme = TIER_COLOR_THEMES[row.color_key];
		const descSuffix = row.description ? ` — *${row.description}*` : "";
		lines.push(`### Hàng ${row.label} (${theme.label})${descSuffix}`);
		if (row.items.length === 0) {
			lines.push("*(Chưa có manga nào trong hàng này)*");
		} else {
			for (const item of row.items) {
				const ratingPart =
					board.settings.show_rating &&
					item.personal_rating !== null &&
					item.personal_rating !== undefined
						? ` — ★ ${item.personal_rating}`
						: "";
				const notePart = item.note ? ` [${item.note}]` : "";
				const yearPart = item.year ? ` (${item.year})` : "";
				lines.push(`- **${item.title}**${yearPart}${ratingPart}${notePart}`);
			}
		}
		lines.push("");
	}

	if (board.unranked_pool.length > 0) {
		lines.push(`### Chưa xếp hạng (${board.unranked_pool.length} bộ)`);
		for (const item of board.unranked_pool) {
			lines.push(`- ${item.title}`);
		}
		lines.push("");
	}
	return lines.join("\n");
}

export function exportTierboardToMarkdown(board: TierboardDetail): void {
	const adapted = adaptTierboardForExport(board);
	const content = generateBoardMarkdown(adapted);
	const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `${adapted.filenameBase}.md`;
	anchor.click();
	URL.revokeObjectURL(url);
}

export function exportTierboardToJson(board: TierboardDetail): void {
	const adapted = adaptTierboardForExport(board);
	const content = JSON.stringify(board, null, 2);
	const blob = new Blob([content], { type: "application/json;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `${adapted.filenameBase}.json`;
	anchor.click();
	URL.revokeObjectURL(url);
}

/**
 * Generate formatted Markdown string of the tierlist.
 */
export function generateTierlistMarkdown(tierlist: TierlistDetail): string {
	const lines: string[] = [];

	lines.push(`# Bảng xếp hạng tác phẩm: ${tierlist.creator_name}`);
	lines.push(`> **Tiêu đề**: ${tierlist.title}`);
	if (tierlist.description) {
		lines.push(`> **Mô tả**: ${tierlist.description}`);
	}
	lines.push(
		`> **Phân loại**: ${tierlist.category_tag} · **Tỷ lệ hoàn thành**: ${tierlist.analytics.completion_pct}% (${tierlist.analytics.ranked_count}/${tierlist.analytics.total_creator_mangas} bộ)`,
	);
	lines.push("");

	for (const row of tierlist.tiers) {
		const theme = TIER_COLOR_THEMES[row.color_key];
		const descSuffix = row.description ? ` — *${row.description}*` : "";
		lines.push(`### Hàng ${row.label} (${theme.label})${descSuffix}`);

		if (row.items.length === 0) {
			lines.push("*(Chưa có manga nào trong hàng này)*");
		} else {
			for (const item of row.items) {
				const ratingPart =
					tierlist.settings.show_rating &&
					item.personal_rating !== null &&
					item.personal_rating !== undefined
						? ` — ★ ${item.personal_rating}`
						: "";
				const notePart = item.note ? ` [${item.note}]` : "";
				const yearPart = item.year ? ` (${item.year})` : "";
				lines.push(`- **${item.title}**${yearPart}${ratingPart}${notePart}`);
			}
		}
		lines.push("");
	}

	if (tierlist.unranked_pool.length > 0) {
		lines.push(`### Chưa xếp hạng (${tierlist.unranked_pool.length} bộ)`);
		for (const item of tierlist.unranked_pool) {
			lines.push(`- ${item.title}`);
		}
		lines.push("");
	}

	return lines.join("\n");
}

/**
 * Download Markdown file.
 */
export function exportTierlistToMarkdown(tierlist: TierlistDetail): void {
	const content = generateTierlistMarkdown(tierlist);
	const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `${tierlist.creator_name.replace(/\s+/g, "_")}_tierlist.md`;
	anchor.click();
	URL.revokeObjectURL(url);
}

/**
 * Download raw JSON file.
 */
export function exportTierlistToJson(tierlist: TierlistDetail): void {
	const content = JSON.stringify(tierlist, null, 2);
	const blob = new Blob([content], { type: "application/json;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `${tierlist.creator_name.replace(/\s+/g, "_")}_tierlist.json`;
	anchor.click();
	URL.revokeObjectURL(url);
}
