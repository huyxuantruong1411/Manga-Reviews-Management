import { useRef, useState } from "react";
import type { NavigateFunction } from "react-router-dom";
import client from "../../api/client";
import { publishToPool } from "../../api/datalakePool";
import type { AlertType } from "../../hooks/useAlert";
import type { AuditLog, Manga, Review } from "./types";

interface UseMangaDetailActionsParams {
	id: string | undefined;
	manga: Manga | null;
	setManga: React.Dispatch<React.SetStateAction<Manga | null>>;
	setReviews: React.Dispatch<React.SetStateAction<Review[]>>;
	setHistory: React.Dispatch<React.SetStateAction<AuditLog[]>>;
	navigate: NavigateFunction;
	showAlert: (opts: {
		title: string;
		message: string;
		type?: AlertType;
	}) => void;
	showToast: (message: string, type?: AlertType) => void;
	confirm: (opts: {
		title: string;
		message: string;
		confirmLabel?: string;
		cancelLabel?: string;
		variant?: "danger" | "default" | "warning";
	}) => Promise<boolean>;
	activeTask: { _id: string } | undefined;
	cancelGlobalTask: (taskId: string) => Promise<boolean>;
	onReviewCreated?: (reviewId: string) => void;
}

export function useMangaDetailActions({
	id,
	manga,
	setManga,
	setReviews,
	setHistory,
	navigate,
	showAlert,
	showToast,
	confirm,
	activeTask,
	cancelGlobalTask,
	onReviewCreated,
}: UseMangaDetailActionsParams) {
	const [pushingToPool, setPushingToPool] = useState(false);
	const [enrichingTrackers, setEnrichingTrackers] = useState(false);
	const [selectedReview, setSelectedReview] = useState<Review | null>(null);
	const [reviewTitle, setReviewTitle] = useState("");
	const [isCreatingReview, setIsCreatingReview] = useState(false);
	const isSavingReviewRef = useRef(false);

	const handlePushToPool = async () => {
		if (!manga?._id) return;
		try {
			setPushingToPool(true);
			const res = await publishToPool({
				source_manga_ids: [manga._id],
				auto_deduplicate_pages: false,
				mark_etl_ready: true,
			});
			if (res.success_count > 0) {
				showToast(
					"Đã đóng gói và đẩy manga vào Storage Pool thành công!",
					"success",
				);
			} else {
				showToast(
					res.results[0]?.error || "Không thể đẩy vào Storage Pool",
					"warning",
				);
			}
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Đẩy vào Pool thất bại",
				"error",
			);
		} finally {
			setPushingToPool(false);
		}
	};

	const handleEnrichTrackers = async () => {
		if (!manga) return;
		try {
			setEnrichingTrackers(true);
			const res = await client.post(
				`/api/manga/${manga._id}/enrich-trackers?force_refresh=true`,
			);
			setManga((prev) =>
				prev
					? {
							...prev,
							...res.data,
							cover_url: res.data.cover_url || prev.cover_url || null,
						}
					: res.data,
			);
			const historyRes = await client.get(`/api/manga/${id}/history`);
			setHistory(historyRes.data);
			showToast("Đã làm giàu metadata từ trackers.", "success");
		} catch {
			showToast(
				"Không làm giàu được metadata. Kiểm tra kết nối rồi thử lại.",
				"error",
			);
		} finally {
			setEnrichingTrackers(false);
		}
	};

	const handleDeleteManga = async () => {
		if (!manga) return;
		const accepted = await confirm({
			title: "Xóa bộ manga?",
			message: `Bạn có chắc chắn muốn xóa "${manga.title}"? Toàn bộ bài review liên quan cũng sẽ bị xóa.`,
			confirmLabel: "Xóa manga",
			cancelLabel: "Giữ lại",
			variant: "danger",
		});
		if (!accepted) return;
		try {
			await client.delete(`/api/manga/${manga._id}`);
			showToast("Đã xóa manga khỏi thư viện.", "success");
			navigate("/");
		} catch {
			showAlert({
				title: "Delete Failed",
				message: "Failed to delete manga.",
				type: "error",
			});
		}
	};

	const handleQuickUpdateStatus = async (newStatus: string) => {
		if (!manga || manga.read_status === newStatus) return;
		try {
			const payload = {
				read_status: newStatus,
				tag_ids: manga.tag_ids,
				personal_rating: manga.personal_rating,
			};
			const formData = new FormData();
			formData.append("metadata", JSON.stringify(payload));
			const res = await client.put(`/api/manga/${manga._id}`, formData, {
				headers: { "Content-Type": "multipart/form-data" },
			});
			setManga((prev) =>
				prev
					? {
							...prev,
							...res.data,
							cover_url: res.data.cover_url || prev.cover_url || null,
						}
					: res.data,
			);
			const historyRes = await client.get(`/api/manga/${id}/history`);
			setHistory(historyRes.data);
			showToast("Đã cập nhật trạng thái đọc.", "success");
		} catch {
			showToast("Không cập nhật được trạng thái đọc. Thử lại.", "error");
		}
	};

	const handleQuickUpdateRating = async (newRating: number | null) => {
		if (!manga) return;
		try {
			const payload = {
				read_status: manga.read_status,
				tag_ids: manga.tag_ids,
				personal_rating: newRating,
			};
			const formData = new FormData();
			formData.append("metadata", JSON.stringify(payload));
			const res = await client.put(`/api/manga/${manga._id}`, formData, {
				headers: { "Content-Type": "multipart/form-data" },
			});
			setManga((prev) =>
				prev
					? {
							...prev,
							...res.data,
							cover_url: res.data.cover_url || prev.cover_url || null,
						}
					: res.data,
			);
			const historyRes = await client.get(`/api/manga/${id}/history`);
			setHistory(historyRes.data);
			showToast("Đã cập nhật điểm đánh giá.", "success");
		} catch {
			showToast("Không cập nhật được điểm đánh giá. Thử lại.", "error");
		}
	};

	const cancelActiveTask = async () => {
		if (!activeTask) return;
		const success = await cancelGlobalTask(activeTask._id);
		if (success) {
			showAlert({
				title: "Cancel Requested",
				message: "Cancellation request sent.",
				type: "info",
			});
		}
	};

	const handleSelectReview = (review: Review) => {
		setSelectedReview(review);
		setReviewTitle(review.title);
		setIsCreatingReview(false);
	};

	const handleStartCreateReview = () => {
		setSelectedReview(null);
		setReviewTitle("Review mới");
		setIsCreatingReview(true);
	};

	const handleDeleteReview = async (reviewId: string) => {
		const accepted = await confirm({
			title: "Xóa bài đánh giá?",
			message:
				"Bạn có chắc chắn muốn xóa bài đánh giá này? Hành động không thể hoàn tác.",
			confirmLabel: "Xóa bài",
			cancelLabel: "Giữ lại",
			variant: "danger",
		});
		if (!accepted) return;
		try {
			await client.delete(`/api/manga/${manga?._id}/reviews/${reviewId}`);
			setReviews((prev) => prev.filter((r) => r._id !== reviewId));
			if (selectedReview?._id === reviewId) setSelectedReview(null);
			showAlert({
				title: "Review Deleted",
				message: "Review deleted successfully.",
				type: "success",
			});
		} catch {
			showAlert({
				title: "Delete Failed",
				message: "Failed to delete review.",
				type: "error",
			});
		}
	};

	const handleCleanupTabs = async () => {
		if (!selectedReview) return;
		try {
			const res = await client.post(
				`/api/manga/${manga?._id}/reviews/${selectedReview._id}/cleanup`,
			);
			setSelectedReview(res.data);
			showToast("Tab clean-up completed successfully!", "success");
		} catch {
			showToast("Failed to clean up tabs.", "error");
		}
	};

	const handleSaveReview = async (
		contentJson: Record<string, unknown>,
		options?: { skipUrlSync?: boolean },
	): Promise<boolean> => {
		if (!manga) return false;
		if (!reviewTitle.trim()) {
			showToast("Review title is required.", "warning");
			return false;
		}
		if (isSavingReviewRef.current) return false;
		isSavingReviewRef.current = true;
		try {
			if (selectedReview) {
				const res = await client.put(
					`/api/manga/${manga._id}/reviews/${selectedReview._id}`,
					{ title: reviewTitle, content_json: contentJson },
				);
				setReviews((prev) =>
					prev.map((r) => (r._id === selectedReview._id ? res.data : r)),
				);
				setSelectedReview(res.data);
				showToast("Đã cập nhật review.", "success");
				return true;
			}
			const res = await client.post(`/api/manga/${manga._id}/reviews`, {
				title: reviewTitle,
				content_json: contentJson,
			});
			setReviews((prev) => [
				res.data,
				...prev.filter((r) => r._id !== res.data._id),
			]);
			setSelectedReview(res.data);
			setIsCreatingReview(false);
			if (!options?.skipUrlSync && res.data?._id) {
				onReviewCreated?.(res.data._id);
			}
			showToast("Đã lưu review.", "success");
			return true;
		} catch {
			showToast(
				"Không lưu được review. Bản nháp vẫn được giữ cục bộ.",
				"error",
			);
			return false;
		} finally {
			isSavingReviewRef.current = false;
		}
	};

	return {
		pushingToPool,
		enrichingTrackers,
		selectedReview,
		setSelectedReview,
		reviewTitle,
		setReviewTitle,
		isCreatingReview,
		setIsCreatingReview,
		handlePushToPool,
		handleEnrichTrackers,
		handleDeleteManga,
		handleQuickUpdateStatus,
		handleQuickUpdateRating,
		cancelActiveTask,
		handleSelectReview,
		handleStartCreateReview,
		handleDeleteReview,
		handleCleanupTabs,
		handleSaveReview,
	};
}
