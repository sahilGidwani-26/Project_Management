import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, FileText, ImageIcon, Loader2, Lock, MessageSquare, Paperclip, Pencil, Send, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { api, apiError } from "@/lib/api";
import { Attachment, Comment, WorkspaceMember } from "@/types";
import { useAuth } from "@/hooks/useAuth";
import { usePermissions } from "@/hooks/usePermissions";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { renderLiteMarkdown } from "@/lib/markdown";
import { formatDateTime, initials } from "@/lib/utils";

/** Lists of tasks show a comment count, so they are refreshed after every change here. */
const LIST_KEYS = ["tasks-list", "tasks", "my-tasks", "project-tasks", "calendar-deadlines"];

export function TaskDiscussion({ taskId, workspaceId }: { taskId: string; workspaceId: string }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { canComment, can } = usePermissions();

  const [content, setContent] = useState("");
  const [mentionIds, setMentionIds] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { data: comments } = useQuery({
    queryKey: ["comments", taskId],
    queryFn: async () => (await api.get(`/tasks/${taskId}/comments`)).data.data as Comment[],
    refetchInterval: 15_000, // other people's comments show up on their own
  });
  const { data: members } = useQuery({
    queryKey: ["members", workspaceId],
    queryFn: async () => (await api.get(`/workspaces/${workspaceId}/members`)).data.data as WorkspaceMember[],
    enabled: !!workspaceId && can("people.view"),
    retry: false,
  });
  const { data: attachments } = useQuery({
    queryKey: ["attachments", taskId],
    queryFn: async () => (await api.get(`/attachments?taskId=${taskId}`)).data.data as Attachment[],
  });

  const refreshLists = () => qc.invalidateQueries({ predicate: (q) => LIST_KEYS.includes(String(q.queryKey[0])) });
  const reload = () => { qc.invalidateQueries({ queryKey: ["comments", taskId] }); refreshLists(); };

  const sorted = [...(comments || [])].sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt)); // newest first
  const matching = mentionQuery !== null ? (members || []).filter((m) => m.userId.name.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 6) : [];

  /* ------------------------------- writing ------------------------------- */

  const onChange = (value: string) => {
    setContent(value);
    const cursor = textareaRef.current?.selectionStart ?? value.length;
    const before = value.slice(0, cursor);
    const at = before.lastIndexOf("@");
    if (at === -1 || /\s/.test(before.slice(at + 1))) setMentionQuery(null);
    else setMentionQuery(before.slice(at + 1));
  };

  const pickMention = (m: WorkspaceMember) => {
    const cursor = textareaRef.current?.selectionStart ?? content.length;
    const at = content.slice(0, cursor).lastIndexOf("@");
    setContent(`${content.slice(0, at)}@${m.userId.name} ${content.slice(cursor)}`);
    setMentionIds((p) => Array.from(new Set([...p, m.userId._id])));
    setMentionQuery(null);
    setTimeout(() => textareaRef.current?.focus(), 0);
  };

  const post = async () => {
    const text = content.trim();
    if (!text || posting) return;
    setPosting(true);
    try {
      await api.post(`/tasks/${taskId}/comments`, { content: text, mentions: mentionIds });
      setContent("");
      setMentionIds([]);
      reload();
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setPosting(false);
    }
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("taskId", taskId);
      await api.post("/attachments", fd, { headers: { "Content-Type": "multipart/form-data" } });
      qc.invalidateQueries({ queryKey: ["attachments", taskId] });
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      toast.success("File attached");
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setUploading(false);
    }
  };

  /* ------------------------- editing and deleting (own) ------------------------- */

  const saveEdit = async (id: string) => {
    const text = editText.trim();
    if (!text) return toast.error("A comment cannot be empty");
    setBusyId(id);
    try {
      await api.patch(`/tasks/comments/${id}`, { content: text });
      setEditId(null);
      reload();
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (id: string) => {
    if (!window.confirm("Delete this comment?")) return;
    setBusyId(id);
    try {
      await api.delete(`/tasks/comments/${id}`);
      reload();
    } catch (err) {
      toast.error(apiError(err));
    } finally {
      setBusyId(null);
    }
  };

  const mine = (c: Comment) => !!user && String((c.userId as any)?._id) === String(user._id);
  const edited = (c: Comment) => !!(c as any).updatedAt && +new Date((c as any).updatedAt) - +new Date(c.createdAt) > 5000;

  /* -------------------------------- screen -------------------------------- */

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <h4 className="flex items-center gap-2 pr-8 text-sm font-semibold">
        <MessageSquare className="h-4 w-4 text-muted-foreground" /> Comments
        {!!comments?.length && <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{comments.length}</span>}
      </h4>

      {/* the box to write in is on top, so it is always visible */}
      {canComment ? (
        <div className="relative rounded-xl border border-border bg-card p-3 transition-shadow focus-within:ring-2 focus-within:ring-ring/40">
          <div className="flex gap-2.5">
            <Avatar className="mt-0.5 h-7 w-7 shrink-0"><AvatarImage src={user?.profileImage} /><AvatarFallback className="text-[10px]">{initials(user?.name)}</AvatarFallback></Avatar>
            <Textarea
              ref={textareaRef}
              rows={2}
              value={content}
              onChange={(e) => onChange(e.target.value)}
              placeholder="Write a comment… use @ to mention someone"
              className="min-h-[64px] flex-1 resize-none border-0 bg-transparent p-1 shadow-none focus-visible:ring-0"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && mentionQuery === null) { e.preventDefault(); post(); }
              }}
            />
          </div>

          {mentionQuery !== null && matching.length > 0 && (
            <div className="absolute left-12 top-full z-20 mt-1 w-56 rounded-md border border-border bg-popover shadow-md">
              {matching.map((m) => (
                <button type="button" key={m.userId._id} onClick={() => pickMention(m)} className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-secondary">
                  <Avatar className="h-5 w-5"><AvatarImage src={m.userId.profileImage} /><AvatarFallback className="text-[9px]">{initials(m.userId.name)}</AvatarFallback></Avatar>
                  {m.userId.name}
                </button>
              ))}
            </div>
          )}

          {file && (
            <div className="mt-2 flex items-center gap-2 rounded-md bg-secondary px-2 py-1.5 text-xs">
              <Paperclip className="h-3.5 w-3.5 shrink-0" />
              <span className="flex-1 truncate">{file.name}</span>
              <button type="button" aria-label="Remove file" onClick={() => setFile(null)}><X className="h-3.5 w-3.5" /></button>
              <Button type="button" size="sm" className="h-6 text-xs" disabled={uploading} onClick={upload}>{uploading ? <Loader2 className="h-3 w-3 animate-spin" /> : "Attach"}</Button>
            </div>
          )}

          <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2">
            <div className="flex items-center gap-2">
              <input ref={fileInputRef} type="file" className="hidden" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 px-2 text-xs text-muted-foreground" onClick={() => fileInputRef.current?.click()}><Paperclip className="h-3.5 w-3.5" /> Attach file</Button>
              <span className="hidden text-[11px] text-muted-foreground sm:inline">Enter to send · Shift+Enter for a new line</span>
            </div>
            <Button type="button" size="sm" disabled={posting || !content.trim()} onClick={post}>
              {posting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Comment
            </Button>
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3 text-sm text-muted-foreground"><Lock className="h-4 w-4 shrink-0" /> Your role can read comments but not write them.</p>
      )}

      {!!attachments?.length && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Files ({attachments.length})</p>
          {attachments.map((a) => (
            <a key={a._id} href={a.fileUrl} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-md border border-border px-2 py-1.5 text-xs hover:bg-secondary">
              {a.fileType.startsWith("image/") ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
              <span className="flex-1 truncate">{a.fileName}</span>
              <span className="text-muted-foreground">{(a.fileSize / 1024).toFixed(0)} KB</span>
            </a>
          ))}
        </div>
      )}

      <div className="max-h-[50vh] min-h-0 space-y-4 overflow-y-auto pr-1">
        {comments && !sorted.length && <p className="py-6 text-center text-sm text-muted-foreground">No comments yet. Be the first to write one.</p>}
        {sorted.map((c) => (
          <div key={c._id} className="group flex gap-2.5">
            <Avatar className="mt-0.5 h-7 w-7 shrink-0"><AvatarImage src={c.userId.profileImage} /><AvatarFallback className="text-[10px]">{initials(c.userId.name)}</AvatarFallback></Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="text-sm font-medium">{c.userId.name}</span>
                <span className="text-[11px] text-muted-foreground">{formatDateTime(c.createdAt)}{edited(c) ? " · edited" : ""}</span>
                {mine(c) && editId !== c._id && (
                  <span className="ml-auto flex gap-0.5 opacity-100 sm:opacity-0 sm:transition-opacity sm:group-hover:opacity-100">
                    <button type="button" aria-label="Edit comment" disabled={busyId === c._id} onClick={() => { setEditId(c._id); setEditText(c.content); }} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"><Pencil className="h-3.5 w-3.5" /></button>
                    <button type="button" aria-label="Delete comment" disabled={busyId === c._id} onClick={() => remove(c._id)} className="rounded p-1 text-muted-foreground hover:bg-secondary hover:text-destructive"><Trash2 className="h-3.5 w-3.5" /></button>
                  </span>
                )}
              </div>
              {editId === c._id ? (
                <div className="mt-1 space-y-2">
                  <Textarea rows={3} value={editText} autoFocus onChange={(e) => setEditText(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busyId === c._id} onClick={() => saveEdit(c._id)}>{busyId === c._id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Save</Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditId(null)}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="text-sm text-foreground/90 [&_p]:mb-0" dangerouslySetInnerHTML={{ __html: renderLiteMarkdown(c.content) }} />
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}