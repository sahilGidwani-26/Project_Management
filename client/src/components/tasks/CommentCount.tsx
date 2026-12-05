import { MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";

/** A small speech bubble with the number of comments. `always` shows it even for 0 (so people see they can comment). */
export function CommentCount({ n = 0, always, className }: { n?: number; always?: boolean; className?: string }) {
  if (!n && !always) return null;
  return (
    <span title={n ? `${n} comment${n === 1 ? "" : "s"}` : "No comments yet"} className={cn("inline-flex items-center gap-1 text-xs", n ? "text-foreground" : "text-muted-foreground/60", className)}>
      <MessageSquare className="h-3.5 w-3.5" />{n}
    </span>
  );
}