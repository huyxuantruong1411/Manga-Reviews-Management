import {
	AlertTriangle,
	Check,
	Copy,
	Download,
	FileDown,
	FileText,
	GitCompare,
	ImageIcon,
	Layers,
	Plus,
	Redo2,
	RotateCw,
	Sparkles,
	Star,
	Trash2,
	Undo2,
} from "lucide-react";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	autoSeedTierlist,
	cloneTierlist,
	createCreatorTierlist,
	deleteTierlist,
	fetchCreatorTierlists,
	fetchTierlistDetail,
	updateTierlist,
} from "@/api/tierlists";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogMedia,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
	buildCreatorTierlistUpdatePayload,
	type CreatorBoardMeta,
	computeBoardAnalytics,
	hydrateTierlistDetailFromBoard,
	type ItemCustomization,
	isCreatorMetaEqual,
	matchesCreatorRoleFilter,
	tierlistDetailToBoardState,
} from "@/features/tierboard/adapters";
import type { BoardState } from "@/features/tierboard/model";
import { TierBoard } from "@/features/tierboard/TierBoard";
import type { BoardCardItem } from "@/features/tierboard/types";
import { useAutosave } from "@/features/tierboard/useAutosave";
import { useBoardHistory } from "@/features/tierboard/useBoardHistory";
import { useMangaBlur } from "@/hooks/useMangaBlur";
import type {
	CardSize,
	CreatorRoleFilter,
	HydratedTierItem,
	MangaCoverOption,
	PresetKind,
	TierlistDetail,
	TierlistSummary,
} from "@/types/tierlist";
import { TierItemCustomizeModal } from "./TierItemCustomizeModal";
import {
	exportTierlistToJson,
	exportTierlistToMarkdown,
	exportTierlistToPng,
	generateTierlistMarkdown,
} from "./TierlistExportService";
import { ConfirmModal, NoticeModal } from "./TierlistFeedbackModal";
import { TierlistVersionCompareModal } from "./TierlistVersionCompareModal";

interface CreatorTierlistWorkspaceProps {
	creatorName: string;
	activeTierlistId?: string | null;
	onSelectTierlistId?: (id: string) => void;
	onDirtyChange?: (isDirty: boolean) => void;
}

interface CreatorDraftSnapshot {
	board: BoardState;
	meta: CreatorBoardMeta;
	customizations: Record<string, ItemCustomization>;
}

const EMPTY_BOARD: BoardState = { rows: [], poolIds: [], excludedIds: [] };
const DEFAULT_META: CreatorBoardMeta = {
	title: "",
	description: null,
	category_tag: "Tổng hợp",
	settings: {
		card_aspect: "portrait",
		card_size: "normal",
		show_title: true,
		show_rating: true,
		show_role_badge: false,
		role_filter: "all",
	},
};

function customizationsMapToRecord(
	map: ReadonlyMap<string, ItemCustomization>,
): Record<string, ItemCustomization> {
	const rec: Record<string, ItemCustomization> = {};
	for (const [key, value] of map.entries()) {
		rec[key] = value;
	}
	return rec;
}

export const CreatorTierlistWorkspace: React.FC<
	CreatorTierlistWorkspaceProps
> = ({ creatorName, activeTierlistId, onSelectTierlistId, onDirtyChange }) => {
	const { rules: streamRules, shouldBlur } = useMangaBlur();

	const [summaries, setSummaries] = useState<TierlistSummary[]>([]);
	const [baseDetail, setBaseDetail] = useState<TierlistDetail | null>(null);
	const [itemsById, setItemsById] = useState<Map<string, HydratedTierItem>>(
		() => new Map(),
	);
	const [customizationsById, setCustomizationsById] = useState<
		Map<string, ItemCustomization>
	>(() => new Map());
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [roleFilter, setRoleFilter] = useState<CreatorRoleFilter>("all");

	// Modals
	const [showCreateModal, setShowCreateModal] = useState(false);
	const [newTitle, setNewTitle] = useState("");
	const [newCategory, setNewCategory] = useState("Tổng hợp");
	const [newPreset, setNewPreset] = useState<PresetKind>("standard");
	const [newAutoSeed, setNewAutoSeed] = useState(false);

	const [showCloneModal, setShowCloneModal] = useState(false);
	const [cloneTitle, setCloneTitle] = useState("");
	const [cloneAsDefault, setCloneAsDefault] = useState(false);

	const [showCompareModal, setShowCompareModal] = useState(false);
	const [customizingItem, setCustomizingItem] =
		useState<HydratedTierItem | null>(null);

	const [exportMenuOpen, setExportMenuOpen] = useState(false);
	const [exportingPng, setExportingPng] = useState(false);
	const [safeExportPng, setSafeExportPng] = useState(true);
	const [copiedMarkdown, setCopiedMarkdown] = useState(false);

	useEffect(() => {
		if (streamRules.enabled) setSafeExportPng(true);
	}, [streamRules.enabled]);

	const [confirmModal, setConfirmModal] = useState<{
		isOpen: boolean;
		title: string;
		description: React.ReactNode;
		confirmText?: string;
		cancelText?: string;
		variant?: "destructive" | "warning" | "primary" | "info";
		iconType?: "trash" | "warning" | "sparkles" | "info";
		onConfirm: () => void | Promise<void>;
	}>({
		isOpen: false,
		title: "",
		description: "",
		onConfirm: () => {},
	});

	const [noticeModal, setNoticeModal] = useState<{
		isOpen: boolean;
		title: string;
		description: React.ReactNode;
		type?: "error" | "warning" | "info" | "success";
		actionText?: string;
	}>({
		isOpen: false,
		title: "",
		description: "",
		type: "info",
	});

	const history = useBoardHistory<CreatorBoardMeta>(
		{ board: EMPTY_BOARD, meta: DEFAULT_META },
		isCreatorMetaEqual,
	);
	const currentMeta = history.present.meta ?? DEFAULT_META;
	const baseDetailRef = useRef<TierlistDetail | null>(null);
	baseDetailRef.current = baseDetail;
	const customRef = useRef<Map<string, ItemCustomization>>(customizationsById);
	customRef.current = customizationsById;

	const autosave = useAutosave<CreatorDraftSnapshot>({
		entityKey: baseDetail ? `creator:${baseDetail._id}` : null,
		initialRevision: baseDetail?.revision ?? 1,
		enableRouteBlocker: Boolean(baseDetail),
		serializeDraft: (snap) => snap,
		saveFn: async (snap, expectedRevision) => {
			const id = baseDetailRef.current?._id;
			if (!id) throw new Error("Không tìm thấy bảng xếp hạng đang mở.");
			const payload = buildCreatorTierlistUpdatePayload(
				snap.board,
				new Map(Object.entries(snap.customizations)),
				snap.meta,
				expectedRevision,
			);
			const saved = await updateTierlist(id, payload);
			// Refresh version summary list without overwriting live board state
			fetchCreatorTierlists(creatorName)
				.then(setSummaries)
				.catch(() => {});
			return { revision: saved.revision };
		},
		fetchLatestRevisionFn: async () => {
			const id = baseDetailRef.current?._id;
			if (!id) throw new Error("Missing tierlist id");
			const fresh = await fetchTierlistDetail(id);
			return fresh.revision;
		},
	});

	useEffect(() => {
		onDirtyChange?.(autosave.hasUnsavedChanges);
	}, [autosave.hasUnsavedChanges, onDirtyChange]);

	const applyLoadedDetail = useCallback(
		(detail: TierlistDetail) => {
			const adapted = tierlistDetailToBoardState(detail);
			setBaseDetail(detail);
			setItemsById(adapted.itemsById);
			setCustomizationsById(adapted.customizationsById);
			customRef.current = adapted.customizationsById;
			setRoleFilter(adapted.meta.settings.role_filter ?? "all");
			history.reset({ board: adapted.board, meta: adapted.meta });
			autosave.resetSync(detail.revision);
		},
		[autosave.resetSync, history.reset],
	);

	const loadSummariesAndDetail = useCallback(
		async (targetId?: string | null) => {
			if (!creatorName) return;
			try {
				setLoading(true);
				setError(null);

				const list = await fetchCreatorTierlists(creatorName);
				setSummaries(list);

				if (list.length === 0) {
					setBaseDetail(null);
					setLoading(false);
					return;
				}

				let idToLoad = targetId || activeTierlistId;
				if (!idToLoad || !list.some((s) => s._id === idToLoad)) {
					const def = list.find((s) => s.is_default) || list[0];
					idToLoad = def._id;
				}

				if (onSelectTierlistId && idToLoad !== activeTierlistId) {
					onSelectTierlistId(idToLoad);
				}

				const detail = await fetchTierlistDetail(idToLoad);
				applyLoadedDetail(detail);
			} catch (err: unknown) {
				const msg =
					(err as { response?: { data?: { detail?: string } } })?.response?.data
						?.detail || "Không thể tải danh sách bảng xếp hạng của tác giả.";
				setError(msg);
			} finally {
				setLoading(false);
			}
		},
		[activeTierlistId, applyLoadedDetail, creatorName, onSelectTierlistId],
	);

	useEffect(() => {
		void loadSummariesAndDetail();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [creatorName]);

	const commitChange = useCallback(
		(
			nextBoard: BoardState,
			nextMeta?: CreatorBoardMeta,
			nextCustomizations?: Map<string, ItemCustomization>,
		) => {
			const metaToUse = nextMeta ?? currentMeta;
			const customToUse = nextCustomizations ?? customRef.current;
			history.commit(nextBoard, metaToUse);
			if (nextCustomizations) {
				customRef.current = nextCustomizations;
				setCustomizationsById(nextCustomizations);
			}
			autosave.queueSave({
				board: nextBoard,
				meta: metaToUse,
				customizations: customizationsMapToRecord(customToUse),
			});
		},
		[autosave.queueSave, currentMeta, history.commit],
	);

	const handleUndo = useCallback(() => {
		const prev = history.undo();
		if (prev) {
			autosave.queueSave({
				board: prev.board,
				meta: prev.meta ?? currentMeta,
				customizations: customizationsMapToRecord(customRef.current),
			});
		}
	}, [autosave.queueSave, currentMeta, history.undo]);

	const handleRedo = useCallback(() => {
		const next = history.redo();
		if (next) {
			autosave.queueSave({
				board: next.board,
				meta: next.meta ?? currentMeta,
				customizations: customizationsMapToRecord(customRef.current),
			});
		}
	}, [autosave.queueSave, currentMeta, history.redo]);

	const switchVersion = useCallback(
		async (tierlistId: string) => {
			onSelectTierlistId?.(tierlistId);
			try {
				setLoading(true);
				const detail = await fetchTierlistDetail(tierlistId);
				applyLoadedDetail(detail);
			} catch (err: unknown) {
				setNoticeModal({
					isOpen: true,
					title: "Lỗi chuyển phiên bản",
					description:
						(err as { message?: string })?.message ||
						"Không thể tải chi tiết phiên bản bảng xếp hạng.",
					type: "error",
				});
			} finally {
				setLoading(false);
			}
		},
		[applyLoadedDetail, onSelectTierlistId],
	);

	const handleSelectVersion = useCallback(
		async (tierlistId: string) => {
			if (!baseDetail || tierlistId === baseDetail._id) return;
			const flushed = await autosave.flush();
			if (!flushed) {
				setConfirmModal({
					isOpen: true,
					title: "Chưa lưu được thay đổi",
					description:
						"Hệ thống chưa thể lưu các thay đổi gần nhất lên máy chủ. Chuyển phiên bản bây giờ có thể làm mất bản chỉnh sửa chưa lưu.",
					confirmText: "Vẫn chuyển",
					cancelText: "Ở lại",
					variant: "warning",
					iconType: "warning",
					onConfirm: () => {
						setConfirmModal((prev) => ({ ...prev, isOpen: false }));
						void switchVersion(tierlistId);
					},
				});
				return;
			}
			void switchVersion(tierlistId);
		},
		[autosave, baseDetail, switchVersion],
	);

	const handleApplyCustomization = useCallback(
		(mangaId: string, coverOption: MangaCoverOption | null, note: string) => {
			const nextCustom = new Map(customRef.current);
			nextCustom.set(mangaId, {
				selected_cover_art_id: coverOption ? coverOption.cover_art_id : null,
				selected_minio_key: coverOption ? coverOption.minio_key : null,
				note: note || null,
			});
			setItemsById((prev) => {
				const existing = prev.get(mangaId);
				if (!existing) return prev;
				const nextMap = new Map(prev);
				nextMap.set(mangaId, {
					...existing,
					note: note || null,
					selected_cover_art_id: coverOption ? coverOption.cover_art_id : null,
					selected_minio_key: coverOption ? coverOption.minio_key : null,
					cover_url: coverOption
						? coverOption.cover_url
						: existing.default_cover_url,
				});
				return nextMap;
			});
			commitChange(history.board, currentMeta, nextCustom);
		},
		[commitChange, currentMeta, history.board],
	);

	const handleAutoSeed = useCallback(() => {
		if (!baseDetail) return;
		setConfirmModal({
			isOpen: true,
			title: "Tự động phân bổ theo điểm số?",
			description:
				"Thao tác này sẽ lưu thay đổi hiện tại rồi phân loại toàn bộ manga có điểm cá nhân vào các hàng theo điểm số. Lịch sử Hoàn tác sẽ được đặt lại.",
			confirmText: "Xác nhận phân bổ",
			cancelText: "Hủy bỏ",
			variant: "primary",
			iconType: "sparkles",
			onConfirm: async () => {
				setConfirmModal((prev) => ({ ...prev, isOpen: false }));
				try {
					setLoading(true);
					await autosave.flush();
					const seeded = await autoSeedTierlist(baseDetail._id);
					applyLoadedDetail(seeded);
					setNoticeModal({
						isOpen: true,
						title: "Đã phân bổ thành công",
						description:
							"Toàn bộ tác phẩm có điểm số đã được tự động xếp vào các hàng tương ứng.",
						type: "success",
					});
				} catch (err: unknown) {
					setNoticeModal({
						isOpen: true,
						title: "Lỗi xếp hạng tự động",
						description:
							(err as { message?: string })?.message ||
							"Không thể tự động xếp hạng theo điểm lúc này.",
						type: "error",
					});
				} finally {
					setLoading(false);
				}
			},
		});
	}, [applyLoadedDetail, autosave, baseDetail]);

	const handleCreateNew = async () => {
		if (!newTitle.trim()) return;
		try {
			setLoading(true);
			setShowCreateModal(false);
			await autosave.flush();
			const created = await createCreatorTierlist(creatorName, {
				title: newTitle.trim(),
				category_tag: newCategory.trim() || "Tổng hợp",
				preset: newPreset,
				auto_seed_by_rating: newAutoSeed,
			});
			setNewTitle("");
			await loadSummariesAndDetail(created._id);
		} catch (err: unknown) {
			setNoticeModal({
				isOpen: true,
				title: "Lỗi tạo bảng mới",
				description:
					(err as { message?: string })?.message ||
					"Không thể tạo bảng xếp hạng mới lúc này.",
				type: "error",
			});
		} finally {
			setLoading(false);
		}
	};

	const handleClone = async () => {
		if (!baseDetail || !cloneTitle.trim()) return;
		try {
			setLoading(true);
			setShowCloneModal(false);
			await autosave.flush();
			const cloned = await cloneTierlist(
				baseDetail._id,
				cloneTitle.trim(),
				cloneAsDefault,
			);
			setCloneTitle("");
			await loadSummariesAndDetail(cloned._id);
		} catch (err: unknown) {
			setNoticeModal({
				isOpen: true,
				title: "Lỗi nhân bản",
				description:
					(err as { message?: string })?.message ||
					"Không thể nhân bản bảng xếp hạng này.",
				type: "error",
			});
		} finally {
			setLoading(false);
		}
	};

	const handleDelete = () => {
		if (!baseDetail) return;
		const deletingTitle = currentMeta.title;
		setConfirmModal({
			isOpen: true,
			title: `Xóa phiên bản "${deletingTitle}"?`,
			description: `Bạn có chắc chắn muốn xóa phiên bản bảng xếp hạng "${deletingTitle}"? Hành động này không thể hoàn tác.`,
			confirmText: "Xác nhận xóa",
			cancelText: "Hủy bỏ",
			variant: "destructive",
			iconType: "trash",
			onConfirm: async () => {
				setConfirmModal((prev) => ({ ...prev, isOpen: false }));
				try {
					setLoading(true);
					await deleteTierlist(baseDetail._id);
					await loadSummariesAndDetail();
					setNoticeModal({
						isOpen: true,
						title: "Đã xóa thành công",
						description: `Phiên bản "${deletingTitle}" đã được xóa.`,
						type: "success",
					});
				} catch (err: unknown) {
					setNoticeModal({
						isOpen: true,
						title: "Lỗi xóa bảng",
						description:
							(err as { message?: string })?.message ||
							"Không thể xóa bảng xếp hạng này.",
						type: "error",
					});
				} finally {
					setLoading(false);
				}
			},
		});
	};

	const buildExportDetail = useCallback((): TierlistDetail | null => {
		if (!baseDetail) return null;
		return hydrateTierlistDetailFromBoard(
			baseDetail,
			history.board,
			itemsById,
			customizationsById,
			currentMeta,
			autosave.revision,
		);
	}, [
		autosave.revision,
		baseDetail,
		currentMeta,
		customizationsById,
		history.board,
		itemsById,
	]);

	const handleExportPng = async () => {
		const exportDetail = buildExportDetail();
		if (!exportDetail) return;
		try {
			setExportingPng(true);
			const useSafe = safeExportPng || streamRules.enabled;
			await exportTierlistToPng(exportDetail, {
				safeExport: useSafe,
				streaming: streamRules.enabled,
				isCensored: (it) =>
					streamRules.enabled
						? Boolean(it.cover_censored || shouldBlur(it))
						: shouldBlur(it) ||
							(it.content_rating ?? "unknown").toLowerCase() !== "safe",
			});
		} catch (err: unknown) {
			setNoticeModal({
				isOpen: true,
				title: "Lỗi xuất ảnh PNG",
				description:
					(err as { message?: string })?.message ||
					"Không thể kết xuất ảnh bảng xếp hạng lúc này.",
				type: "error",
			});
		} finally {
			setExportingPng(false);
		}
	};

	const handleCopyMarkdown = async () => {
		const exportDetail = buildExportDetail();
		if (!exportDetail) return;
		await navigator.clipboard.writeText(generateTierlistMarkdown(exportDetail));
		setCopiedMarkdown(true);
		setTimeout(() => setCopiedMarkdown(false), 2000);
	};

	const handleCardSizeChange = useCallback(
		(size: CardSize) => {
			commitChange(history.board, {
				...currentMeta,
				settings: { ...currentMeta.settings, card_size: size },
			});
		},
		[commitChange, currentMeta, history.board],
	);

	const analytics = useMemo(
		() =>
			computeBoardAnalytics(
				history.board,
				itemsById,
				currentMeta.settings.show_rating,
				baseDetail?.analytics.total_creator_mangas ?? 0,
			),
		[
			baseDetail?.analytics.total_creator_mangas,
			currentMeta.settings.show_rating,
			history.board,
			itemsById,
		],
	);

	const poolItemPredicate = useCallback(
		(item: BoardCardItem) =>
			matchesCreatorRoleFilter(item.creator_role, roleFilter),
		[roleFilter],
	);

	const roleFilterSelect = (
		<Select
			value={roleFilter}
			onValueChange={(v) => setRoleFilter(v as CreatorRoleFilter)}
		>
			<SelectTrigger
				className="h-8 w-32 text-xs"
				aria-label="Lọc vai trò tác giả"
			>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				<SelectItem value="all">Mọi vai trò</SelectItem>
				<SelectItem value="author">Chỉ Tác giả</SelectItem>
				<SelectItem value="artist">Chỉ Họa sĩ</SelectItem>
				<SelectItem value="both">Cả hai</SelectItem>
			</SelectContent>
		</Select>
	);

	const renderSaveStatus = () => {
		if (autosave.status === "saving" || autosave.status === "pending") {
			return (
				<Badge variant="secondary" data-testid="tierlist-save-status">
					Đang lưu…
				</Badge>
			);
		}
		if (autosave.status === "saved") {
			return (
				<Badge
					variant="outline"
					className="border-emerald-500/40 text-emerald-700 dark:text-emerald-400"
					data-testid="tierlist-save-status"
				>
					<Check className="mr-1 size-3" aria-hidden="true" />
					Đã lưu
				</Badge>
			);
		}
		if (autosave.status === "error") {
			return (
				<Button
					type="button"
					size="sm"
					variant="destructive"
					onClick={() => void autosave.retry()}
					data-testid="tierlist-save-status"
				>
					<AlertTriangle className="mr-1 size-3.5" aria-hidden="true" />
					Lưu lỗi – Thử lại
				</Button>
			);
		}
		if (autosave.status === "conflict") {
			return (
				<Badge variant="destructive" data-testid="tierlist-save-status">
					Xung đột phiên bản (409)
				</Badge>
			);
		}
		return (
			<Badge variant="outline" data-testid="tierlist-save-status">
				Đã lưu ✓
			</Badge>
		);
	};

	if (loading) {
		return (
			<div className="space-y-3 py-4" role="status" aria-label="Đang tải bảng">
				<Skeleton className="h-16 w-full rounded-xl" />
				<Skeleton className="h-28 w-full rounded-xl" />
				<Skeleton className="h-28 w-full rounded-xl" />
				<Skeleton className="h-28 w-full rounded-xl" />
			</div>
		);
	}

	if (error && !baseDetail) {
		return (
			<div className="mx-auto max-w-md space-y-4 py-12 text-center">
				<Alert variant="destructive">
					<AlertDescription>{error}</AlertDescription>
				</Alert>
				<Button
					type="button"
					variant="outline"
					onClick={() => void loadSummariesAndDetail()}
				>
					<RotateCw className="mr-2 size-4" aria-hidden="true" />
					Thử lại
				</Button>
			</div>
		);
	}

	if (!baseDetail) {
		return (
			<div className="mx-auto max-w-xl space-y-6 rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
				<div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
					<Layers className="size-7" aria-hidden="true" />
				</div>
				<div className="space-y-2">
					<h3 className="font-spartan text-2xl font-extrabold text-foreground">
						Chưa có Bảng xếp hạng nào
					</h3>
					<p className="text-sm text-muted-foreground">
						Tạo bảng xếp hạng đầu tiên cho tác giả{" "}
						<strong className="text-foreground">{creatorName}</strong>.
					</p>
				</div>
				<div className="grid grid-cols-1 gap-3 pt-2 sm:grid-cols-3">
					<Button
						type="button"
						variant="outline"
						className="h-auto flex-col items-start gap-1 whitespace-normal p-4 text-left"
						onClick={async () => {
							try {
								setLoading(true);
								const created = await createCreatorTierlist(creatorName, {
									title: "Bảng xếp hạng tổng hợp",
									preset: "standard",
								});
								await loadSummariesAndDetail(created._id);
							} catch (e: unknown) {
								setNoticeModal({
									isOpen: true,
									title: "Lỗi khởi tạo mẫu",
									description:
										(e as { message?: string })?.message ||
										"Không thể tạo bảng xếp hạng mẫu.",
									type: "error",
								});
							} finally {
								setLoading(false);
							}
						}}
					>
						<span className="text-sm font-bold">Chuẩn S – D</span>
						<span className="text-xs font-normal text-muted-foreground">
							5 hàng S, A, B, C, D tiêu chuẩn.
						</span>
					</Button>
					<Button
						type="button"
						variant="secondary"
						className="h-auto flex-col items-start gap-1 whitespace-normal p-4 text-left"
						onClick={async () => {
							try {
								setLoading(true);
								const created = await createCreatorTierlist(creatorName, {
									title: "Xếp theo điểm cá nhân",
									preset: "standard",
									auto_seed_by_rating: true,
								});
								await loadSummariesAndDetail(created._id);
							} catch (e: unknown) {
								setNoticeModal({
									isOpen: true,
									title: "Lỗi khởi tạo mẫu",
									description:
										(e as { message?: string })?.message ||
										"Không thể tạo bảng xếp hạng mẫu.",
									type: "error",
								});
							} finally {
								setLoading(false);
							}
						}}
					>
						<span className="flex items-center gap-1 text-sm font-bold text-primary">
							<Sparkles className="size-3.5" aria-hidden="true" />
							Tự xếp theo điểm
						</span>
						<span className="text-xs font-normal text-muted-foreground">
							Phân bổ theo điểm đánh giá cá nhân.
						</span>
					</Button>
					<Button
						type="button"
						variant="outline"
						className="h-auto flex-col items-start gap-1 whitespace-normal p-4 text-left"
						onClick={async () => {
							try {
								setLoading(true);
								const created = await createCreatorTierlist(creatorName, {
									title: "Góc nhìn phê bình",
									preset: "critic",
								});
								await loadSummariesAndDetail(created._id);
							} catch (e: unknown) {
								setNoticeModal({
									isOpen: true,
									title: "Lỗi khởi tạo mẫu",
									description:
										(e as { message?: string })?.message ||
										"Không thể tạo bảng xếp hạng mẫu.",
									type: "error",
								});
							} finally {
								setLoading(false);
							}
						}}
					>
						<span className="text-sm font-bold">Tiêu chí phê bình</span>
						<span className="text-xs font-normal text-muted-foreground">
							Tuyệt tác, Xuất sắc, Đáng đọc…
						</span>
					</Button>
				</div>
				<NoticeModal
					isOpen={noticeModal.isOpen}
					onClose={() => setNoticeModal((prev) => ({ ...prev, isOpen: false }))}
					title={noticeModal.title}
					description={noticeModal.description}
					type={noticeModal.type}
					actionText={noticeModal.actionText}
				/>
			</div>
		);
	}

	const anyModalOpen =
		showCreateModal ||
		showCloneModal ||
		showCompareModal ||
		Boolean(customizingItem) ||
		confirmModal.isOpen ||
		noticeModal.isOpen ||
		autosave.status === "conflict" ||
		autosave.blockerState === "blocked";

	return (
		<div className="space-y-4">
			{/* Draft restore banner */}
			{autosave.restorableDraft && (
				<Alert>
					<AlertDescription className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-xs">
							Phát hiện bản nháp cục bộ chưa lưu lên máy chủ. Bạn có muốn khôi
							phục?
						</span>
						<div className="flex items-center gap-2">
							<Button
								type="button"
								size="sm"
								variant="outline"
								onClick={() => autosave.discardRestorableDraft()}
							>
								Bỏ qua
							</Button>
							<Button
								type="button"
								size="sm"
								onClick={() => {
									const draft = autosave.acceptRestorableDraft();
									if (!draft) return;
									const restoredCustom = new Map(
										Object.entries(draft.snapshot.customizations ?? {}),
									);
									commitChange(
										draft.snapshot.board,
										draft.snapshot.meta,
										restoredCustom,
									);
								}}
							>
								Khôi phục bản nháp
							</Button>
						</div>
					</AlertDescription>
				</Alert>
			)}

			{/* Version Switcher & Actions */}
			<div className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-3 lg:flex-row lg:items-center">
				<div className="flex flex-wrap items-center gap-2">
					<span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
						Phiên bản ({summaries.length}):
					</span>
					<div className="flex flex-wrap items-center gap-1.5">
						{summaries.map((s) => {
							const isActive = s._id === baseDetail._id;
							return (
								<Button
									key={s._id}
									type="button"
									size="sm"
									variant={isActive ? "default" : "secondary"}
									onClick={() => void handleSelectVersion(s._id)}
									className="max-w-52 gap-1.5"
								>
									{s.is_default && (
										<Star className="size-3 fill-current" aria-hidden="true" />
									)}
									<span className="truncate">{s.title}</span>
									<span className="text-xs opacity-75">
										(v{isActive ? autosave.revision : s.revision})
									</span>
								</Button>
							);
						})}
					</div>
					{renderSaveStatus()}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => setShowCreateModal(true)}
					>
						<Plus className="mr-1.5 size-3.5" aria-hidden="true" />
						Tạo mới
					</Button>
					<Button
						type="button"
						size="sm"
						variant="outline"
						onClick={() => {
							setCloneTitle(`${currentMeta.title} (Bản sao)`);
							setShowCloneModal(true);
						}}
					>
						<Copy className="mr-1.5 size-3.5" aria-hidden="true" />
						Nhân bản
					</Button>
					{summaries.length > 1 && (
						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={() => setShowCompareModal(true)}
						>
							<GitCompare className="mr-1.5 size-3.5" aria-hidden="true" />
							So sánh
						</Button>
					)}
					<Button
						type="button"
						size="sm"
						variant="outline"
						className="text-destructive hover:bg-destructive/10"
						onClick={handleDelete}
					>
						<Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
						Xóa
					</Button>
				</div>
			</div>

			{/* Board Toolbar */}
			<div className="space-y-3 rounded-xl border border-border bg-card p-3">
				<div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
					<div className="w-full space-y-1.5 md:max-w-md">
						<Input
							value={currentMeta.title}
							onChange={(e) =>
								commitChange(history.board, {
									...currentMeta,
									title: e.target.value,
								})
							}
							aria-label="Tiêu đề bảng xếp hạng"
							className="font-spartan text-lg font-extrabold"
						/>
						<div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
							<span>Phân loại:</span>
							<Input
								value={currentMeta.category_tag}
								onChange={(e) =>
									commitChange(history.board, {
										...currentMeta,
										category_tag: e.target.value,
									})
								}
								aria-label="Phân loại bảng"
								className="h-7 w-32 text-xs"
							/>
							<span>
								· Đã xếp: {analytics.ranked_count}/
								{analytics.total_creator_mangas} ({analytics.completion_pct}%)
							</span>
						</div>
					</div>

					<div className="flex flex-wrap items-center justify-end gap-2">
						<div className="inline-flex rounded-lg border border-border bg-background p-0.5">
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={!history.canUndo}
								onClick={handleUndo}
								title="Hoàn tác (Ctrl+Z)"
								aria-label="Hoàn tác"
							>
								<Undo2 className="size-4" aria-hidden="true" />
							</Button>
							<Button
								type="button"
								size="icon-sm"
								variant="ghost"
								disabled={!history.canRedo}
								onClick={handleRedo}
								title="Làm lại (Ctrl+Shift+Z)"
								aria-label="Làm lại"
							>
								<Redo2 className="size-4" aria-hidden="true" />
							</Button>
						</div>

						<Button
							type="button"
							size="sm"
							variant="outline"
							onClick={handleAutoSeed}
						>
							<Sparkles
								className="mr-1.5 size-3.5 text-primary"
								aria-hidden="true"
							/>
							Xếp theo điểm
						</Button>

						<Popover open={exportMenuOpen} onOpenChange={setExportMenuOpen}>
							<PopoverTrigger asChild>
								<Button type="button" size="sm" variant="outline">
									<Download className="mr-1.5 size-3.5" aria-hidden="true" />
									Xuất bảng
								</Button>
							</PopoverTrigger>
							<PopoverContent
								align="end"
								className="flex w-60 flex-col gap-1 p-1.5"
							>
								<div className="flex items-center gap-2 border-b border-border/60 px-2 py-1.5">
									<Checkbox
										id="tierlist-safe-export-toggle"
										checked={safeExportPng || streamRules.enabled}
										disabled={streamRules.enabled}
										onCheckedChange={(checked) =>
											setSafeExportPng(Boolean(checked))
										}
									/>
									<Label
										htmlFor="tierlist-safe-export-toggle"
										className="cursor-pointer text-xs font-medium"
									>
										Xuất bản an toàn (che 18+)
									</Label>
								</div>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start"
									disabled={exportingPng}
									onClick={() => {
										setExportMenuOpen(false);
										void handleExportPng();
									}}
								>
									<ImageIcon
										className="mr-2 size-3.5 text-primary"
										aria-hidden="true"
									/>
									{exportingPng ? "Đang dựng ảnh…" : "Xuất ảnh PNG sắc nét"}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start"
									onClick={() => {
										setExportMenuOpen(false);
										void handleCopyMarkdown();
									}}
								>
									{copiedMarkdown ? (
										<Check
											className="mr-2 size-3.5 text-emerald-500"
											aria-hidden="true"
										/>
									) : (
										<Copy className="mr-2 size-3.5" aria-hidden="true" />
									)}
									{copiedMarkdown
										? "Đã sao chép Markdown!"
										: "Sao chép Markdown"}
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start"
									onClick={() => {
										const detail = buildExportDetail();
										if (detail) exportTierlistToMarkdown(detail);
										setExportMenuOpen(false);
									}}
								>
									<FileText className="mr-2 size-3.5" aria-hidden="true" />
									Tải file Markdown (.md)
								</Button>
								<Button
									type="button"
									size="sm"
									variant="ghost"
									className="justify-start"
									onClick={() => {
										const detail = buildExportDetail();
										if (detail) exportTierlistToJson(detail);
										setExportMenuOpen(false);
									}}
								>
									<FileDown className="mr-2 size-3.5" aria-hidden="true" />
									Tải file JSON (.json)
								</Button>
							</PopoverContent>
						</Popover>
					</div>
				</div>

				<div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-2.5 text-xs">
					<div className="flex flex-wrap items-center gap-2">
						<span className="font-semibold text-muted-foreground">
							Tỷ lệ thẻ:
						</span>
						<Button
							type="button"
							size="sm"
							variant={
								currentMeta.settings.card_aspect === "portrait"
									? "secondary"
									: "ghost"
							}
							className="h-7 px-2 text-xs"
							onClick={() =>
								commitChange(history.board, {
									...currentMeta,
									settings: {
										...currentMeta.settings,
										card_aspect: "portrait",
									},
								})
							}
						>
							Dọc 2:3
						</Button>
						<Button
							type="button"
							size="sm"
							variant={
								currentMeta.settings.card_aspect === "square"
									? "secondary"
									: "ghost"
							}
							className="h-7 px-2 text-xs"
							onClick={() =>
								commitChange(history.board, {
									...currentMeta,
									settings: {
										...currentMeta.settings,
										card_aspect: "square",
									},
								})
							}
						>
							Vuông 1:1
						</Button>
					</div>

					<div className="flex flex-wrap items-center gap-4">
						<div className="flex items-center gap-2">
							<Switch
								id="creator-tl-show-title"
								checked={currentMeta.settings.show_title}
								onCheckedChange={(checked) =>
									commitChange(history.board, {
										...currentMeta,
										settings: {
											...currentMeta.settings,
											show_title: checked,
										},
									})
								}
							/>
							<Label htmlFor="creator-tl-show-title" className="text-xs">
								Hiện tên truyện
							</Label>
						</div>
						<div className="flex items-center gap-2">
							<Switch
								id="creator-tl-show-rating"
								checked={currentMeta.settings.show_rating}
								onCheckedChange={(checked) =>
									commitChange(history.board, {
										...currentMeta,
										settings: {
											...currentMeta.settings,
											show_rating: checked,
										},
									})
								}
							/>
							<Label htmlFor="creator-tl-show-rating" className="text-xs">
								Hiện điểm số
							</Label>
						</div>
					</div>
				</div>
			</div>

			{/* Shared TierBoard Engine */}
			<TierBoard
				board={history.board}
				itemsById={itemsById}
				settings={currentMeta.settings}
				onCommitBoard={(nextBoard) => commitChange(nextBoard)}
				onUndo={handleUndo}
				onRedo={handleRedo}
				canUndo={history.canUndo}
				canRedo={history.canRedo}
				onCardSizeChange={handleCardSizeChange}
				onCustomizeItem={(item) => {
					const full = itemsById.get(item.manga_id);
					if (full) setCustomizingItem(full);
				}}
				poolExtraFilters={roleFilterSelect}
				poolItemPredicate={poolItemPredicate}
				shortcutsActive={!anyModalOpen}
			/>

			{/* 409 Conflict Dialog */}
			<AlertDialog open={autosave.status === "conflict"}>
				<AlertDialogContent>
					<AlertDialogHeader className="pt-1">
						<AlertDialogMedia className="border-warning-border/70 bg-warning-subtle text-warning ring-4 ring-warning/10">
							<AlertTriangle className="size-6" aria-hidden="true" />
						</AlertDialogMedia>
						<AlertDialogTitle>Xung đột phiên bản (409)</AlertDialogTitle>
						<AlertDialogDescription>
							Bảng xếp hạng này đã được sửa từ một tab hoặc thiết bị khác. Chọn
							cách xử lý:
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel
							onClick={() => void switchVersion(baseDetail._id)}
						>
							Tải bản mới
						</AlertDialogCancel>
						<AlertDialogAction onClick={() => void autosave.forceOverwrite()}>
							Ghi đè bằng bản của tôi
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Route Leave Blocker Dialog */}
			<AlertDialog open={autosave.blockerState === "blocked"}>
				<AlertDialogContent>
					<AlertDialogHeader className="pt-1">
						<AlertDialogMedia className="border-warning-border/70 bg-warning-subtle text-warning ring-4 ring-warning/10">
							<AlertTriangle className="size-6" aria-hidden="true" />
						</AlertDialogMedia>
						<AlertDialogTitle>Đang có thay đổi chưa lưu</AlertDialogTitle>
						<AlertDialogDescription>
							Bảng xếp hạng còn thay đổi chưa đồng bộ lên máy chủ. Bạn muốn xử
							lý thế nào?
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel onClick={() => autosave.stayBlocked()}>
							Ở lại
						</AlertDialogCancel>
						<Button
							type="button"
							variant="outline"
							className="font-semibold sm:min-w-24"
							onClick={() => autosave.proceedBlocked()}
						>
							Rời đi không lưu
						</Button>
						<AlertDialogAction
							onClick={() => void autosave.saveAndProceedBlocked()}
						>
							Lưu & Rời đi
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			<TierItemCustomizeModal
				item={customizingItem}
				isOpen={Boolean(customizingItem)}
				onClose={() => setCustomizingItem(null)}
				onApply={handleApplyCustomization}
			/>

			{/* Modal: Create New Version */}
			<Dialog open={showCreateModal} onOpenChange={setShowCreateModal}>
				<DialogContent className="max-w-md p-6">
					<DialogHeader>
						<DialogTitle className="font-spartan text-lg font-bold">
							Tạo bảng xếp hạng mới
						</DialogTitle>
						<DialogDescription>
							Khởi tạo bảng xếp hạng mới cho tác giả {creatorName}.
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-4 py-2">
						<div className="space-y-1.5">
							<Label htmlFor="new-tierlist-title" className="text-xs font-bold">
								Tiêu đề bảng:
							</Label>
							<Input
								id="new-tierlist-title"
								value={newTitle}
								onChange={(e) => setNewTitle(e.target.value)}
								placeholder="Ví dụ: Bảng xếp hạng 2026…"
							/>
						</div>
						<div className="space-y-1.5">
							<Label
								htmlFor="new-tierlist-category"
								className="text-xs font-bold"
							>
								Phân loại:
							</Label>
							<Input
								id="new-tierlist-category"
								value={newCategory}
								onChange={(e) => setNewCategory(e.target.value)}
							/>
						</div>
						<div className="space-y-1.5">
							<Label
								htmlFor="new-tierlist-preset"
								className="text-xs font-bold"
							>
								Mẫu hàng:
							</Label>
							<Select
								value={newPreset}
								onValueChange={(v) => setNewPreset(v as PresetKind)}
							>
								<SelectTrigger id="new-tierlist-preset">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									<SelectItem value="standard">Chuẩn S, A, B, C, D</SelectItem>
									<SelectItem value="critic">Góc nhìn phê bình</SelectItem>
									<SelectItem value="score_based">Theo thang điểm</SelectItem>
									<SelectItem value="empty">Trống (1 hàng S)</SelectItem>
								</SelectContent>
							</Select>
						</div>
						<div className="flex items-center gap-2 pt-1">
							<Checkbox
								id="new-tierlist-autoseed"
								checked={newAutoSeed}
								onCheckedChange={(checked) => setNewAutoSeed(Boolean(checked))}
							/>
							<Label
								htmlFor="new-tierlist-autoseed"
								className="cursor-pointer text-xs"
							>
								Tự động xếp hạng theo điểm cá nhân
							</Label>
						</div>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setShowCreateModal(false)}
						>
							Hủy bỏ
						</Button>
						<Button
							type="button"
							disabled={!newTitle.trim()}
							onClick={() => void handleCreateNew()}
						>
							Tạo bảng
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			{/* Modal: Clone Version */}
			<Dialog open={showCloneModal} onOpenChange={setShowCloneModal}>
				<DialogContent className="max-w-md p-6">
					<DialogHeader>
						<DialogTitle className="font-spartan text-lg font-bold">
							Nhân bản Bảng xếp hạng
						</DialogTitle>
						<DialogDescription>
							Tạo bản sao độc lập từ bảng hiện tại.
						</DialogDescription>
					</DialogHeader>
					<div className="space-y-4 py-2">
						<div className="space-y-1.5">
							<Label
								htmlFor="clone-tierlist-title"
								className="text-xs font-bold"
							>
								Tiêu đề bản sao mới:
							</Label>
							<Input
								id="clone-tierlist-title"
								value={cloneTitle}
								onChange={(e) => setCloneTitle(e.target.value)}
							/>
						</div>
						<div className="flex items-center gap-2">
							<Checkbox
								id="clone-as-default"
								checked={cloneAsDefault}
								onCheckedChange={(checked) =>
									setCloneAsDefault(Boolean(checked))
								}
							/>
							<Label
								htmlFor="clone-as-default"
								className="cursor-pointer text-xs"
							>
								Đặt bản sao này làm mặc định
							</Label>
						</div>
					</div>
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							onClick={() => setShowCloneModal(false)}
						>
							Hủy bỏ
						</Button>
						<Button
							type="button"
							disabled={!cloneTitle.trim()}
							onClick={() => void handleClone()}
						>
							Nhân bản ngay
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>

			<TierlistVersionCompareModal
				creatorName={creatorName}
				availableVersions={summaries}
				currentTierlistId={baseDetail._id}
				isOpen={showCompareModal}
				onClose={() => setShowCompareModal(false)}
			/>

			<ConfirmModal
				isOpen={confirmModal.isOpen}
				onClose={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
				onConfirm={confirmModal.onConfirm}
				title={confirmModal.title}
				description={confirmModal.description}
				confirmText={confirmModal.confirmText}
				cancelText={confirmModal.cancelText}
				variant={confirmModal.variant}
				iconType={confirmModal.iconType}
			/>

			<NoticeModal
				isOpen={noticeModal.isOpen}
				onClose={() => setNoticeModal((prev) => ({ ...prev, isOpen: false }))}
				title={noticeModal.title}
				description={noticeModal.description}
				type={noticeModal.type}
				actionText={noticeModal.actionText}
			/>
		</div>
	);
};
