import { BarChart3, Compass, FileQuestion, Settings } from "lucide-react";
import type React from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";

export const NotFoundPage: React.FC = () => {
	return (
		<div className="mx-auto flex min-h-[60vh] max-w-lg items-center justify-center px-4 py-12">
			<Card className="w-full text-center">
				<CardContent className="flex flex-col items-center gap-4 p-8">
					<div className="flex size-16 items-center justify-center rounded-2xl bg-primary/15 text-primary">
						<FileQuestion className="size-8" aria-hidden="true" />
					</div>
					<div className="space-y-1.5">
						<p className="font-mono text-xs font-semibold tracking-widest text-primary uppercase">
							404 · Không tìm thấy trang
						</p>
						<h1 className="font-heading text-2xl font-extrabold text-foreground">
							Trang này không tồn tại
						</h1>
						<p className="text-sm text-muted-foreground">
							Đường dẫn có thể đã thay đổi hoặc bộ manga đã bị xóa. Bạn có thể
							quay lại thư viện hoặc nhấn <Kbd>Ctrl</Kbd> + <Kbd>K</Kbd> để tìm
							nhanh.
						</p>
					</div>
					<div className="flex flex-wrap items-center justify-center gap-2 pt-2">
						<Button type="button" asChild>
							<Link to="/">
								<Compass className="size-4" />
								<span>Về thư viện Manga</span>
							</Link>
						</Button>
						<Button type="button" variant="outline" asChild>
							<Link to="/analytics">
								<BarChart3 className="size-4" />
								<span>Phân tích</span>
							</Link>
						</Button>
						<Button type="button" variant="ghost" asChild>
							<Link to="/settings">
								<Settings className="size-4" />
								<span>Cài đặt</span>
							</Link>
						</Button>
					</div>
				</CardContent>
			</Card>
		</div>
	);
};

export default NotFoundPage;
