import { useEffect, useRef, useState, type FormEvent } from "react";
import { useBranch } from "../context/BranchContext";
import { parseAssistantPlan, type AssistantDraft } from "../lib/moodAssistant";
import { supabase } from "../lib/supabase";

type Props = {
  pages: { key: string; label: string }[];
  onNavigate: (page: string) => void;
  onDraft: (draft: AssistantDraft, branchId: string) => void;
};

export default function MoodAssistant({ pages, onNavigate, onDraft }: Props) {
  const { selectedBranch, effectiveBranchId } = useBranch();
  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const branchRef = useRef(effectiveBranchId);
  branchRef.current = effectiveBranchId;

  useEffect(() => () => request.current?.abort(), []);

  function close() {
    request.current?.abort();
    request.current = null;
    setOpen(false);
    setBusy(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current || !prompt.trim()) return;
    const controller = new AbortController();
    request.current = controller;
    const branch = selectedBranch;
    setBusy(true);
    setFeedback("");
    try {
      const { data, error } = await supabase.functions.invoke("mood-assistant", {
        body: { prompt: prompt.trim(), pages, branch: branch?.name ?? null },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (error) {
        const details = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
        throw new Error(details?.message || "تعذر الوصول للمساعد. تأكد إن خدمة المساعد مفعّلة.");
      }
      const plan = parseAssistantPlan(data);
      if (plan.kind === "message") {
        setFeedback(plan.message);
        return;
      }
      const target = plan.kind === "navigate" ? plan.page : "items";
      if (!pages.some((page) => page.key === target)) throw new Error("الصفحة غير متاحة لحسابك.");
      if (plan.kind === "draft") {
        if (!branch || branch.id !== branchRef.current || plan.branch !== branch.name) {
          throw new Error("اختار الفرع المطلوب من فوق وابعث الأمر مرة ثانية.");
        }
        onDraft(plan.draft, branch.id);
      } else {
        onNavigate(target);
      }
      setPrompt("");
      close();
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(error instanceof Error ? error.message : "تعذر تنفيذ الطلب.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <div dir="rtl" className="fixed bottom-4 left-4 z-40">
      {open ? (
        <form onSubmit={submit} aria-label="مساعد مود" className="w-[min(24rem,calc(100vw-2rem))] rounded-2xl border bg-white p-4 text-gray-900 shadow-xl">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-bold">مساعد مود</h2>
            <button type="button" aria-label="إغلاق المساعد" onClick={close}>✕</button>
          </div>
          <p className="mb-2 text-sm text-gray-600">{selectedBranch?.name || "جميع الفروع"}</p>
          <label htmlFor="mood-assistant-prompt" className="sr-only">شن تبي تدير؟</label>
          <textarea id="mood-assistant-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)}
            placeholder="مثلاً: ضيف كيني في قسم الورد الطبيعي" maxLength={1200} rows={3}
            className="w-full rounded-xl border p-3" />
          {feedback && <p role="status" className="my-2 text-sm text-gray-700">{feedback}</p>}
          <button disabled={busy || !prompt.trim()} className="mt-2 w-full rounded-xl bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">
            {busy ? "جاري تجهيز الطلب…" : "إرسال"}
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => { setFeedback(""); setOpen(true); }} className="rounded-full bg-emerald-800 px-5 py-3 font-bold text-white shadow-lg">
          مساعد مود
        </button>
      )}
    </div>
  );
}
