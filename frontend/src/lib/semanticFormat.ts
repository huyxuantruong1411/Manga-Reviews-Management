const VI_NUMBER = new Intl.NumberFormat("vi-VN");
const VI_DATETIME = new Intl.DateTimeFormat("vi-VN", {
	dateStyle: "short",
	timeStyle: "medium",
});
const VI_TIME = new Intl.DateTimeFormat("vi-VN", {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
});

export function formatViNumber(value: number | null | undefined): string {
	if (value === null || value === undefined || !Number.isFinite(value)) {
		return "0";
	}
	return VI_NUMBER.format(value);
}

export function formatViDateTime(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return VI_DATETIME.format(d);
}

export function formatViTimeShort(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return VI_TIME.format(d);
}

export function formatRelativeVi(iso?: string | null): string {
	if (!iso) return "—";
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return "—";
	const diffSec = Math.round((Date.now() - d.getTime()) / 1000);
	if (diffSec < 10) return "Vừa xong";
	if (diffSec < 60) return `${diffSec} giây trước`;
	const diffMin = Math.round(diffSec / 60);
	if (diffMin < 60) return `${diffMin} phút trước`;
	const diffHours = Math.round(diffMin / 60);
	if (diffHours < 24) return `${diffHours} giờ trước`;
	const diffDays = Math.round(diffHours / 24);
	return `${diffDays} ngày trước`;
}

export function formatBytes(bytes: number | null | undefined): string {
	if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
		return "0 B";
	}
	const val = Math.max(0, bytes);
	if (val < 1024) return `${Math.round(val)} B`;
	const kb = val / 1024;
	if (kb < 1024) return `${kb.toFixed(1)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb.toFixed(2)} MB`;
	return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatExpiryVi(iso?: string | null): {
	label: string;
	expired: boolean;
} {
	if (!iso) return { label: "—", expired: false };
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return { label: "—", expired: false };
	const diffMs = ms - Date.now();
	if (diffMs < 0) return { label: "Đã hết hạn", expired: true };
	const diffHours = Math.floor(diffMs / 3_600_000);
	if (diffHours < 1) return { label: "Còn <1 giờ", expired: false };
	if (diffHours < 24) return { label: `Còn ${diffHours} giờ`, expired: false };
	const diffDays = Math.floor(diffHours / 24);
	return { label: `Còn ${diffDays} ngày`, expired: false };
}
