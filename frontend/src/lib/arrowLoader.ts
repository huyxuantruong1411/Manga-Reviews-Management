import { DataType, tableFromIPC } from "apache-arrow";

function normalizeArrowValue(value: unknown, fieldType: DataType): unknown {
	if (value === null || value === undefined) return null;

	if (typeof value === "bigint") {
		if (
			value > BigInt(Number.MAX_SAFE_INTEGER) ||
			value < BigInt(Number.MIN_SAFE_INTEGER)
		) {
			return Number(value);
		}
		return Number(value);
	}

	if (DataType.isDate(fieldType)) {
		if (value instanceof Date) {
			return Number.isNaN(value.getTime())
				? null
				: value.toISOString().slice(0, 10);
		}
		if (typeof value === "number" && Number.isFinite(value)) {
			const dt = new Date(value);
			return Number.isNaN(dt.getTime()) ? null : dt.toISOString().slice(0, 10);
		}
		return String(value);
	}

	if (DataType.isTimestamp(fieldType)) {
		if (value instanceof Date) {
			return Number.isNaN(value.getTime()) ? null : value.toISOString();
		}
		if (typeof value === "number" && Number.isFinite(value)) {
			const dt = new Date(value);
			return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
		}
		return String(value);
	}

	if (value instanceof Date) {
		return Number.isNaN(value.getTime()) ? null : value.toISOString();
	}

	return value;
}

/**
 * Decode an Arrow IPC stream buffer into flat typed objects without loading Perspective WASM.
 * Optional v1.1 columns missing from older v1.0 releases safely default to null.
 */
export function decodeArrowStream<T extends object>(
	buffer: ArrayBuffer,
	expectedColumns?: string[],
): T[] {
	const bytes = new Uint8Array(buffer);
	if (bytes.byteLength === 0) return [];

	const table = tableFromIPC(bytes);
	const fields = table.schema.fields;
	const rowCount = table.numRows;
	const out: T[] = new Array(rowCount);

	const colVectors = fields.map((field, idx) => ({
		name: field.name,
		type: field.type,
		vector: table.getChildAt(idx),
	}));

	for (let r = 0; r < rowCount; r += 1) {
		const row: Record<string, unknown> = {};
		if (expectedColumns) {
			for (const col of expectedColumns) {
				row[col] = null;
			}
		}
		for (const col of colVectors) {
			const raw = col.vector ? col.vector.get(r) : null;
			row[col.name] = normalizeArrowValue(raw, col.type);
		}
		out[r] = row as T;
	}

	return out;
}

function escapeCsvCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	const str = typeof value === "object" ? JSON.stringify(value) : String(value);
	if (/[",\r\n]/.test(str)) {
		return `"${str.replaceAll('"', '""')}"`;
	}
	return str;
}

export interface CsvColumnDef<T> {
	header: string;
	value: (row: T) => unknown;
}

/**
 * Export rows to RFC 4180 CSV with UTF-8 BOM for clean Vietnamese rendering in Excel.
 */
export function exportRowsToCsv<T>(
	filename: string,
	columns: CsvColumnDef<T>[],
	rows: T[],
): void {
	const headerLine = columns.map((c) => escapeCsvCell(c.header)).join(",");
	const dataLines = rows.map((row) =>
		columns.map((c) => escapeCsvCell(c.value(row))).join(","),
	);
	const csv = `\uFEFF${[headerLine, ...dataLines].join("\r\n")}`;
	const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
