import { Keyboard, Search } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { useRegisterShortcuts, useShortcuts } from "@/hooks/useShortcuts";
import {
	formatShortcutKeys,
	parseKeySequence,
	type Shortcut,
	type ShortcutGroup,
} from "@/lib/shortcuts/registry";
import { matchesNormalizedQuery } from "@/lib/vietnameseText";

const GROUP_ORDER: ShortcutGroup[] = [
	"Trang này",
	"Đọc",
	"Duyệt",
	"Điều hướng",
	"Giao diện",
];

function dedupeShortcuts(items: Shortcut[]): Shortcut[] {
	// Keep highest-scope definition per id
	const seen = new Map<string, Shortcut>();
	for (const item of items) {
		seen.set(item.id, item);
	}
	return Array.from(seen.values());
}

export const ShortcutHelp: React.FC = () => {
	const { activeScopes, shortcuts, helpOpen, setHelpOpen, singleKeyShortcuts } =
		useShortcuts();
	const [query, setQuery] = useState("");

	useRegisterShortcuts([
		{
			id: "global.shortcut-help",
			scope: "global",
			keys: "?",
			label: "Mở bảng phím tắt",
			group: "Giao diện",
			handler: (e) => {
				e.preventDefault();
				setHelpOpen(true);
			},
		},
		{
			id: "reader.shortcut-help",
			scope: "reader",
			keys: "?",
			label: "Mở bảng phím tắt",
			group: "Đọc",
			handler: (e) => {
				e.preventDefault();
				setHelpOpen(true);
			},
		},
	]);

	const isReaderActive = activeScopes.includes("reader");

	const grouped = useMemo(() => {
		const eligible = dedupeShortcuts(
			shortcuts.filter((item) => {
				if (!activeScopes.includes(item.scope)) return false;
				if (isReaderActive && item.scope === "global") {
					const first = parseKeySequence(item.keys)[0];
					const isMod = first && (first.mod || first.ctrl || first.meta);
					if (!isMod) return false;
				}
				return true;
			}),
		);

		const filtered = query.trim()
			? eligible.filter((item) =>
					matchesNormalizedQuery(query, item.label, item.keys, item.group),
				)
			: eligible;

		return GROUP_ORDER.map((group) => ({
			group,
			items: filtered.filter((i) => i.group === group),
		})).filter((section) => section.items.length > 0);
	}, [activeScopes, isReaderActive, query, shortcuts]);

	return (
		<Dialog
			open={helpOpen}
			onOpenChange={(next) => {
				setHelpOpen(next);
				if (!next) setQuery("");
			}}
		>
			<DialogContent className="max-h-[85vh] max-w-2xl overflow-hidden p-0">
				<DialogHeader className="border-b border-border px-6 pt-5 pb-4">
					<DialogTitle className="flex items-center gap-2 text-lg">
						<Keyboard className="size-5 text-primary" aria-hidden="true" />
						Phím tắt bàn phím
					</DialogTitle>
					<DialogDescription>
						Hiển thị các phím đang hoạt động ở trang hiện tại.
						{!singleKeyShortcuts &&
							" Phím tắt một ký tự đang tắt trong Cài đặt."}
					</DialogDescription>
					<div className="relative pt-2">
						<Search
							className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 pt-1 text-muted-foreground"
							aria-hidden="true"
						/>
						<Input
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Lọc phím tắt..."
							aria-label="Lọc phím tắt"
							className="pl-9"
						/>
					</div>
				</DialogHeader>

				<div className="max-h-[55vh] space-y-5 overflow-y-auto px-6 py-4">
					{grouped.length === 0 ? (
						<p className="py-8 text-center text-sm text-muted-foreground">
							Không tìm thấy phím tắt phù hợp.
						</p>
					) : (
						grouped.map(({ group, items }) => (
							<section key={group} className="space-y-2">
								<h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
									{group}
								</h3>
								<div className="divide-y divide-border/60 rounded-xl border border-border bg-card">
									{items.map((item) => {
										const chords = formatShortcutKeys(item.keys);
										const disabled = item.enabled === false;
										return (
											<div
												key={item.id}
												className={
													disabled
														? "flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm opacity-50"
														: "flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
												}
											>
												<div className="min-w-0">
													<span className="font-medium text-foreground">
														{item.label}
													</span>
													{disabled && item.disabledReason && (
														<span className="ml-2 text-xs text-muted-foreground">
															({item.disabledReason})
														</span>
													)}
												</div>
												<div className="flex shrink-0 items-center gap-1.5">
													{chords.map((stepTokens, sIdx) => (
														<span
															key={`${item.id}-step-${sIdx}`}
															className="inline-flex items-center gap-1"
														>
															{sIdx > 0 && (
																<span className="text-xs text-muted-foreground">
																	rồi
																</span>
															)}
															{stepTokens.map((tok, tIdx) => (
																<Kbd key={`${item.id}-${sIdx}-${tIdx}`}>
																	{tok}
																</Kbd>
															))}
														</span>
													))}
												</div>
											</div>
										);
									})}
								</div>
							</section>
						))
					)}
				</div>

				<DialogFooter className="border-t border-border bg-muted/40 px-6 py-3 sm:justify-between">
					<p className="text-xs text-muted-foreground">
						Phím không ăn? Chuyển Unikey sang E (tiếng Anh).
					</p>
					<div className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
						<span>Đóng bằng</span>
						<Kbd>Esc</Kbd>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
};
