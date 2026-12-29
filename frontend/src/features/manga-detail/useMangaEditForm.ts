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
		setEditContentRating(manga.content_rating || "safe");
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
			const formData = new FormData();
			formData.append("title", editTitle);
			formData.append("author", editAuthor);
			formData.append("artist", editArtist);
			formData.append("description", editDescription);
			formData.append("year", editYear);
			formData.append("status", editStatus);
			formData.append("content_rating", editContentRating);
			formData.append("publication_demographic", editPublicationDemographic);
			formData.append("original_language", editOriginalLanguage);
			formData.append("published_start_date", editPublishedStartDate);
			formData.append("published_end_date", editPublishedEndDate);
			if (editVolumes !== "") formData.append("volumes", String(editVolumes));
			if (editChapters !== "")
				formData.append("chapters", String(editChapters));
			formData.append("tag_ids", JSON.stringify(editTags));

			if (editCoverFile) {
				formData.append("cover_file", editCoverFile);
			}

			const res = await client.put(`/api/manga/${manga._id}`, formData, {
				headers: {
					"Content-Type": "multipart/form-data",
				},
			});
			setManga(res.data);
			setIsEditOpen(false);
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
