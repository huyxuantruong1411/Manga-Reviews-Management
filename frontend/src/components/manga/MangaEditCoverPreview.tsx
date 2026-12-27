import type React from "react";
import { BlurredCover } from "@/components/ui/BlurredCover";

interface MangaEditCoverPreviewProps {
	editCoverPreview: string | null;
	currentCoverUrl: string | null | undefined;
	coverCensored?: boolean;
	contentRating?: string | null;
	streaming: boolean;
	isBlurred: boolean;
}

export const MangaEditCoverPreview: React.FC<MangaEditCoverPreviewProps> = ({
	editCoverPreview,
	currentCoverUrl,
	coverCensored,
	contentRating,
	streaming,
	isBlurred,
}) => {
	if (editCoverPreview) {
		if (streaming) {
			return (
				<span className="rounded-lg border border-border bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
					Đã ẩn ảnh xem trước khi stream
				</span>
			);
		}
		return (
			<div className="flex items-center space-x-2 text-xs text-muted-foreground">
				<div className="h-16 w-12 overflow-hidden rounded-lg border border-border bg-muted shadow-sm">
					<img
						src={editCoverPreview}
						alt="Preview"
						className="h-full w-full object-cover"
					/>
				</div>
				<span>New cover selected</span>
			</div>
		);
	}
	if (!currentCoverUrl) return null;
	return (
		<div className="flex items-center space-x-2 text-xs text-muted-foreground">
			<div className="h-14 w-10 overflow-hidden rounded-lg border border-border bg-muted opacity-80">
				<BlurredCover
					src={currentCoverUrl}
					alt="Current"
					censored={coverCensored}
					contentRating={contentRating}
					shouldBlur={isBlurred}
					showCensoredTitle={false}
					className="h-full w-full object-cover"
				/>
			</div>
			<span>Current cover active</span>
		</div>
	);
};
