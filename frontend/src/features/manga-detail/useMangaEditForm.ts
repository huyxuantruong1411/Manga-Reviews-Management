import type React from "react";
import { useEffect, useRef, useState } from "react";
import client from "../../api/client";
import type { AlertType } from "../../hooks/useAlert";
import type { AuditLog, Manga } from "./types";

interface UseMangaEditFormOptions {
	id: string | undefined;
	manga: Manga | null;
	setManga: React.Dispatch<React.SetStateAction<Manga | null>>;
	setHistory: React.Dispatch<React.SetStateAction<AuditLog[]>>;
	showAlert: (opts: {
		title: string;
		message: string;
		type?: AlertType;
	}) => void;
	showToast: (message: string, type?: AlertType) => void;
}

export function useMangaEditForm({
	id,
	manga,
	setManga,
	setHistory,
	showAlert,
	showToast,
}: UseMangaEditFormOptions) {
	const [isEditOpen, setIsEditOpen] = useState(false);
	const [editTags, setEditTags] = useState<string[]>([]);
	const [editCoverFile, setEditCoverFile] = useState<File | null>(null);
	const [editCoverPreview, setEditCoverPreview] = useState<string | null>(null);
	const [updating, setUpdating] = useState(false);

	const [editTitle, setEditTitle] = useState("");
	const [editAuthor, setEditAuthor] = useState("");
	const [editArtist, setEditArtist] = useState("");
	const [editDescription, setEditDescription] = useState("");
	const [editYear, setEditYear] = useState("");
	const [editStatus, setEditStatus] = useState("");
	const [editContentRating, setEditContentRating] = useState("");
	const [editPublicationDemographic, setEditPublicationDemographic] =
		useState("");
	const [editOriginalLanguage, setEditOriginalLanguage] = useState("");
	const [editPublishedStartDate, setEditPublishedStartDate] = useState("");
	const [editPublishedEndDate, setEditPublishedEndDate] = useState("");
	const [editVolumes, setEditVolumes] = useState<number | "">("");
	const [editChapters, setEditChapters] = useState<number | "">("");

	const descriptionTextareaRef = useRef<HTMLTextAreaElement | null>(null);

	const autoResizeDescription = () => {
		const el = descriptionTextareaRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.max(180, Math.min(el.scrollHeight, 520))}px`;
	};

	useEffect(() => {
		if (isEditOpen) {
			const timer = setTimeout(autoResizeDescription, 15);
			return () => clearTimeout(timer);
		}
	}, [isEditOpen, editDescription]);

	const handleOpenEdit = () => {
		if (!manga) return;
		setEditTitle(manga.title || "");
		setEditAuthor(manga.author || "");
		setEditArtist(manga.artist || "");
		setEditDescription(manga.description || "");
		setEditYear(manga.year || "");
		setEditStatus(manga.status || "");
		setEditContentRating(manga.content_rating || "");
		setEditPublicationDemographic(manga.publication_demographic || "");
		setEditOriginalLanguage(manga.original_language || "");
		setEditPublishedStartDate(manga.published_start_date || "");
		setEditPublishedEndDate(manga.published_end_date || "");
		setEditVolumes(manga.volumes ?? "");
		setEditChapters(manga.chapters ?? "");
		setEditTags(manga.tag_ids || []);
		setEditCoverFile(null);
		setEditCoverPreview(null);
		setIsEditOpen(true);
	};

	const handleSaveEdit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!manga || !id) return;
		try {
			setUpdating(true);
			const payload = {
				title: editTitle,
				author: editAuthor,
				artist: editArtist,
				description: editDescription,
				year: editYear || null,
				status: editStatus || null,
				content_rating: editContentRating || null,
				publication_demographic: editPublicationDemographic || null,
				original_language: editOriginalLanguage || null,
				published_start_date: editPublishedStartDate || null,
				published_end_date: editPublishedEndDate || null,
				volumes: editVolumes === "" ? null : Number(editVolumes),
				chapters: editChapters === "" ? null : Number(editChapters),
				read_status: manga.read_status || "unread",
				tag_ids: editTags,
				personal_rating: manga.personal_rating ?? null,
			};

			const formData = new FormData();
			formData.append("metadata", JSON.stringify(payload));
			if (editCoverFile) {
				formData.append("cover", editCoverFile);
			}

			const res = await client.put(`/api/manga/${manga._id}`, formData, {
				headers: {
					"Content-Type": "multipart/form-data",
				},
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
			setIsEditOpen(false);
			setEditCoverFile(null);
			setEditCoverPreview(null);
			showToast("Metadata updated successfully!", "success");

			const historyRes = await client.get(`/api/manga/${id}/history`);
			setHistory(historyRes.data);
		} catch (err) {
			console.error("Update failed:", err);
			showAlert({
				title: "Update Failed",
				message: "Failed to update manga details.",
				type: "error",
			});
		} finally {
			setUpdating(false);
		}
	};

	const handleEditCoverChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		if (e.target.files?.[0]) {
			const file = e.target.files[0];
			setEditCoverFile(file);
			setEditCoverPreview(URL.createObjectURL(file));
		}
	};

	return {
		isEditOpen,
		setIsEditOpen,
		editTags,
		setEditTags,
		editCoverFile,
		setEditCoverFile,
		editCoverPreview,
		setEditCoverPreview,
		updating,
		editTitle,
		setEditTitle,
		editAuthor,
		setEditAuthor,
		editArtist,
		setEditArtist,
		editDescription,
		setEditDescription,
		editYear,
		setEditYear,
		editStatus,
		setEditStatus,
		editContentRating,
		setEditContentRating,
		editPublicationDemographic,
		setEditPublicationDemographic,
		editOriginalLanguage,
		setEditOriginalLanguage,
		editPublishedStartDate,
		setEditPublishedStartDate,
		editPublishedEndDate,
		setEditPublishedEndDate,
		editVolumes,
		setEditVolumes,
		editChapters,
		setEditChapters,
		descriptionTextareaRef,
		autoResizeDescription,
		handleOpenEdit,
		handleSaveEdit,
		handleEditCoverChange,
	};
}
